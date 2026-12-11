<?php
/**
 * REST routes under mdw-divi-mcp/v1.
 *
 * Every route checks a real capability in its permission_callback; per-post
 * routes check edit_post for that post. Writes are checksum-guarded,
 * serialized with a MySQL named lock, snapshotted, verified by read-back, and
 * reverted when the stored bytes differ from what was sent.
 *
 * @package   MrDemonWolf\DiviMcp
 * @copyright 2026 MrDemonWolf, Inc.
 * @license   GPL-3.0-or-later
 */

namespace MrDemonWolf\DiviMcp;

use WP_Error;
use WP_REST_Request;
use WP_REST_Server;

defined( 'ABSPATH' ) || exit;

final class Rest {

	private const MAX_BYTES = 2 * 1024 * 1024;

	public static function register(): void {
		$id = '(?P<id>\d+)';

		self::route( '/handshake', WP_REST_Server::READABLE, 'handshake', static fn() => current_user_can( 'edit_posts' ) );
		self::route( '/posts', WP_REST_Server::READABLE, 'list_posts', array( self::class, 'can_list' ) );
		self::route( '/posts', WP_REST_Server::CREATABLE, 'create_post', array( self::class, 'can_create' ) );
		self::route( "/posts/$id", WP_REST_Server::READABLE, 'get_post', array( self::class, 'can_edit_post' ) );
		self::route( "/posts/$id", WP_REST_Server::EDITABLE, 'write_post', array( self::class, 'can_edit_post' ) );
		self::route( '/snapshots', WP_REST_Server::READABLE, 'list_snapshots', array( self::class, 'can_edit_snapshot_parent' ) );
		self::route( "/snapshots/$id/restore", WP_REST_Server::CREATABLE, 'restore_snapshot', array( self::class, 'can_restore' ) );
		self::route( "/snapshots/$id/preview", WP_REST_Server::READABLE, 'preview_snapshot', array( self::class, 'can_restore' ) );
		self::route( '/design', WP_REST_Server::READABLE, 'design', static fn() => current_user_can( 'edit_posts' ) );
		self::route( '/design', WP_REST_Server::EDITABLE, 'design_set', array( Design::class, 'can_manage' ) );
		self::route( '/cache/flush', WP_REST_Server::CREATABLE, 'flush', array( self::class, 'can_flush' ) );
		self::route( "/posts/$id/render", WP_REST_Server::READABLE, 'render', array( self::class, 'can_edit_post' ) );
		self::route( "/posts/$id/duplicate", WP_REST_Server::CREATABLE, 'duplicate', array( self::class, 'can_duplicate' ) );
		self::route( "/posts/$id/seo", WP_REST_Server::READABLE, 'seo_get', array( self::class, 'can_edit_post' ) );
		self::route( "/posts/$id/seo", WP_REST_Server::EDITABLE, 'seo_set', array( self::class, 'can_edit_post' ) );
		self::route( '/presets', WP_REST_Server::READABLE, 'presets_list', static fn() => current_user_can( 'edit_posts' ) );
		self::route( '/presets/import', WP_REST_Server::CREATABLE, 'presets_import', array( Design::class, 'can_manage' ) );
		self::route( '/presets/update', WP_REST_Server::CREATABLE, 'presets_update', array( Design::class, 'can_manage' ) );
		self::route( "/posts/$id/presets", WP_REST_Server::READABLE, 'presets_used', array( self::class, 'can_edit_post' ) );
		self::route( '/library', WP_REST_Server::READABLE, 'library_list', static fn() => self::type_cap( Library::POST_TYPE, 'edit_posts' ) );
		self::route( '/library', WP_REST_Server::CREATABLE, 'library_save', static fn() => self::type_cap( Library::POST_TYPE, 'create_posts' ) && self::type_cap( Library::POST_TYPE, 'publish_posts' ) );
		self::route( '/schema', WP_REST_Server::READABLE, 'schema', static fn() => current_user_can( 'edit_posts' ) );
		self::route( '/fields', WP_REST_Server::READABLE, 'fields_list', static fn() => current_user_can( 'edit_posts' ) );
		self::route( '/fields/export', WP_REST_Server::READABLE, 'fields_export', array( Fields::class, 'can_manage' ) );
		self::route( '/fields/import', WP_REST_Server::CREATABLE, 'fields_import', array( Fields::class, 'can_manage' ) );
		self::route( "/posts/$id/fields", WP_REST_Server::READABLE, 'fields_values', array( self::class, 'can_edit_post' ) );
		self::route( "/posts/$id/fields", WP_REST_Server::EDITABLE, 'fields_set', array( self::class, 'can_edit_post' ) );
		self::route( '/theme-builder', WP_REST_Server::READABLE, 'tb_list', array( ThemeBuilder::class, 'can_manage' ) );
		self::route( '/theme-builder/templates', WP_REST_Server::CREATABLE, 'tb_save', array( ThemeBuilder::class, 'can_manage' ) );
	}

	/**
	 * Argument types WordPress enforces before a callback runs, so a wrong
	 * type is a 400 instead of a loose cast.
	 */
	private const ARGS = array(
		'id'                => array(
			'type'    => 'integer',
			'minimum' => 1,
		),
		'post_id'           => array( 'type' => 'integer' ),
		'content'           => array( 'type' => 'string' ),
		'expected_checksum' => array(
			'type'    => 'string',
			'pattern' => '^[0-9a-f]{64}$',
		),
		'reason'            => array( 'type' => 'string' ),
		'title'             => array( 'type' => 'string' ),
		'name'              => array( 'type' => 'string' ),
		'type'              => array( 'type' => 'string' ),
		'status'            => array(
			'type' => 'string',
			'enum' => array( 'draft', 'publish', 'private', 'pending' ),
		),
		'search'            => array( 'type' => 'string' ),
		'scope'             => array( 'type' => 'string' ),
		'layout_type'       => array( 'type' => 'string' ),
		'width'             => array( 'type' => 'string' ),
		'module'            => array( 'type' => 'string' ),
		'categories'        => array(
			'type'  => 'array',
			'items' => array( 'type' => array( 'string', 'integer' ) ),
		),
		'fields'            => array( 'type' => 'object' ),
	);

	/** Which typed args each callback reads. */
	private const ROUTE_ARGS = array(
		'create_post'      => array( 'content', 'title', 'type', 'status' ),
		'write_post'       => array( 'id', 'content', 'expected_checksum', 'reason' ),
		'get_post'         => array( 'id' ),
		'render'           => array( 'id' ),
		'duplicate'        => array( 'id', 'title', 'status' ),
		'restore_snapshot' => array( 'id', 'expected_checksum' ),
		'preview_snapshot' => array( 'id' ),
		'list_snapshots'   => array( 'post_id' ),
		'seo_get'          => array( 'id' ),
		'seo_set'          => array( 'id', 'fields', 'reason' ),
		'presets_used'     => array( 'id' ),
		'library_list'     => array( 'type', 'scope', 'search' ),
		'library_save'     => array( 'content', 'name', 'layout_type', 'scope', 'width', 'module', 'categories' ),
		'fields_values'    => array( 'id' ),
		'fields_set'       => array( 'id', 'expected_checksum', 'reason' ),
		'fields_import'    => array( 'reason' ),
	);

	private static function route( string $path, string $methods, string $cb, callable $perm ): void {
		$args = array();
		foreach ( self::ROUTE_ARGS[ $cb ] ?? array() as $key ) {
			$args[ $key ] = self::ARGS[ $key ];
		}
		if ( in_array( $cb, array( 'write_post', 'create_post', 'library_save' ), true ) ) {
			$args['content']['required'] = true;
		}
		register_rest_route(
			REST_NS,
			$path,
			array(
				'methods'             => $methods,
				'callback'            => array( self::class, $cb ),
				'permission_callback' => $perm,
				'args'                => $args,
			)
		);
	}

	// ---------- permissions ----------

	private static function allowed_types(): array {
		$types = array( 'page', 'post', 'project', 'et_header_layout', 'et_body_layout', 'et_footer_layout', 'et_pb_layout' );
		return array_values( array_filter( (array) apply_filters( 'mdw_dmcp_post_types', $types ), 'post_type_exists' ) );
	}

	/**
	 * Divi registers its Theme Builder layouts with plain "post" capabilities,
	 * so an Editor could otherwise rewrite the site-wide header or footer.
	 * Require the same rights the Theme Builder itself needs.
	 */
	private static function type_allowed( string $type ): bool {
		if ( ! in_array( $type, self::allowed_types(), true ) ) {
			return false;
		}
		return ! in_array( $type, ThemeBuilder::LAYOUT_TYPES, true ) || ThemeBuilder::can_manage();
	}

	public static function type_cap( string $type, string $cap ): bool {
		$obj = get_post_type_object( $type );
		return $obj && self::type_allowed( $type ) && current_user_can( $obj->cap->$cap );
	}

	/** Statuses that need publish rights (core REST treats private like publish). */
	/** @param mixed $status Requested status. */
	private static function needs_publish( $status ): bool {
		return in_array( $status, array( 'publish', 'private', 'future' ), true );
	}

	public static function can_edit( int $post_id ): bool {
		$post = get_post( $post_id );
		return $post && self::type_allowed( $post->post_type ) && current_user_can( 'edit_post', $post->ID );
	}

	public static function can_list( WP_REST_Request $r ): bool {
		return self::type_cap( (string) self::param( $r, 'type', 'page' ), 'edit_posts' );
	}

	public static function can_create( WP_REST_Request $r ): bool {
		$type = (string) self::param( $r, 'type', 'page' );
		if ( ! self::type_cap( $type, 'create_posts' ) ) {
			return false;
		}
		return ! self::needs_publish( $r['status'] ) || self::type_cap( $type, 'publish_posts' );
	}

	public static function can_edit_post( WP_REST_Request $r ): bool {
		return self::can_edit( (int) $r['id'] );
	}

	/** Post id 0 holds the site-wide design snapshots. */
	public static function can_edit_snapshot_parent( WP_REST_Request $r ): bool {
		$post_id = (int) $r['post_id'];
		return 0 === $post_id ? Design::can_manage() : self::can_edit( $post_id );
	}

	public static function can_restore( WP_REST_Request $r ): bool {
		$snap = Snapshots::get( (int) $r['id'] );
		if ( ! $snap ) {
			return false;
		}
		if ( 'design' === $snap['kind'] ) {
			return Design::can_manage();
		}
		return 'fields' === $snap['kind'] ? Fields::can_manage() : self::can_edit( $snap['post_id'] );
	}

	/** Read the source, and be allowed to create that type (publishing needs publish rights). */
	public static function can_duplicate( WP_REST_Request $r ): bool {
		$post = get_post( (int) $r['id'] );
		if ( ! $post || ! self::can_edit_post( $r ) || ! self::type_cap( $post->post_type, 'create_posts' ) ) {
			return false;
		}
		return ! self::needs_publish( $r['status'] ) || self::type_cap( $post->post_type, 'publish_posts' );
	}

	public static function can_flush( WP_REST_Request $r ): bool {
		return $r['post_id'] ? self::can_edit( (int) $r['post_id'] ) : current_user_can( 'manage_options' );
	}

	// ---------- helpers ----------

	/**
	 * A request parameter, or the default when it is missing or empty.
	 *
	 * @param mixed $fallback Value used when the parameter is missing or empty.
	 * @return mixed
	 */
	private static function param( WP_REST_Request $r, string $key, $fallback ) {
		$value = $r->get_param( $key );
		return ( null === $value || '' === $value || 0 === $value || '0' === $value ) ? $fallback : $value;
	}

	/** Raw stored bytes, bypassing object cache and content filters. */
	private static function raw_content( int $id ): string {
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- exact stored bytes are the point; caches and filters would hide changes.
		return (string) $wpdb->get_var( $wpdb->prepare( "SELECT post_content FROM {$wpdb->posts} WHERE ID = %d", $id ) );
	}

	private static function summary( \WP_Post $p ): array {
		return array(
			'id'       => $p->ID,
			'title'    => html_entity_decode( get_the_title( $p ), ENT_QUOTES ),
			'type'     => $p->post_type,
			'status'   => $p->post_status,
			'modified' => mysql_to_rfc3339( $p->post_modified_gmt ),
			'link'     => (string) get_permalink( $p ),
			'divi5'    => Divi::is_divi5_post( $p->ID ),
		);
	}

	/** SQLite (WordPress Studio, Playground) has no GET_LOCK; its driver returns junk for it. */
	private static function is_sqlite(): bool {
		return defined( 'DB_ENGINE' ) && 'sqlite' === DB_ENGINE;
	}

	/** @param int|string $key Post id, or a scoped key such as "meta_12". */
	private static function lock( $key ): bool {
		global $wpdb;
		if ( ! self::is_sqlite() ) {
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- MySQL named lock; no WordPress API exists.
			return '1' === (string) $wpdb->get_var( $wpdb->prepare( 'SELECT GET_LOCK(%s, 10)', "mdw_dmcp_{$wpdb->prefix}{$key}" ) );
		}
		// add_option() inserts against the unique option_name, so only one
		// request can claim the row. A lock past its expiry is taken over with
		// one conditional UPDATE, so two waiters can never both win it.
		$name = "mdw_dmcp_lock_{$key}";
		for ( $i = 0; $i < 50; $i++ ) {
			if ( add_option( $name, time() + 30, '', false ) ) {
				return true;
			}
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- atomic compare-and-swap; update_option() would read then write.
			$taken = $wpdb->query( $wpdb->prepare( "UPDATE {$wpdb->options} SET option_value = %s WHERE option_name = %s AND CAST(option_value AS INTEGER) < %d", (string) ( time() + 30 ), $name, time() ) );
			if ( 1 === $taken ) {
				wp_cache_delete( $name, 'options' );
				return true;
			}
			usleep( 200000 );
		}
		return false;
	}

	/** @param int|string $key Same key passed to lock(). */
	private static function unlock( $key ): void {
		global $wpdb;
		if ( self::is_sqlite() ) {
			delete_option( "mdw_dmcp_lock_{$key}" );
			return;
		}
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- releases the named lock above.
		$wpdb->query( $wpdb->prepare( 'SELECT RELEASE_LOCK(%s)', "mdw_dmcp_{$wpdb->prefix}{$key}" ) );
	}

	/**
	 * @param mixed $content Raw request value.
	 * @return true|WP_Error
	 */
	private static function validate_content( $content ) {
		if ( ! is_string( $content ) ) {
			return new WP_Error( 'mdw_dmcp_bad_content', 'content must be a string', array( 'status' => 400 ) );
		}
		if ( strlen( $content ) > self::MAX_BYTES ) {
			return new WP_Error( 'mdw_dmcp_too_large', 'content exceeds 2 MB', array( 'status' => 413 ) );
		}
		return true;
	}

	/**
	 * Store content, then confirm the stored bytes are exactly what was sent.
	 * On mismatch, put the previous bytes back and report.
	 */
	/**
	 * Refuse content that adds Divi structure errors, or that puts a global
	 * Library item inside itself. Runs on every write, so a direct REST call
	 * or a remote MCP client gets the same checks as the TypeScript server.
	 *
	 * @return true|WP_Error
	 */
	public static function check_content( int $id, string $content, string $previous ) {
		$cycle = Divi::check_reference_cycle( $id, $content );
		if ( is_wp_error( $cycle ) ) {
			return $cycle;
		}
		try {
			$after = Blocks::parse( $content );
		} catch ( \InvalidArgumentException $e ) {
			return new WP_Error( 'mdw_dmcp_parse', 'Refused: the markup does not parse (nothing was saved). ' . $e->getMessage(), array( 'status' => 422 ) );
		}
		try {
			$before = '' === $previous ? null : Blocks::parse( $previous );
		} catch ( \InvalidArgumentException $e ) {
			$before = null; // Existing content is already broken; judge the new content on its own.
		}
		$guard = Validator::guard( $before, $after );
		return is_wp_error( $guard ) ? $guard : true;
	}

	/** @return true|WP_Error */
	private static function store( int $id, string $content, string $previous, bool $check = true ) {
		if ( $check ) {
			$ok = self::check_content( $id, $content, $previous );
			if ( is_wp_error( $ok ) ) {
				return $ok;
			}
		}
		$result = wp_update_post(
			wp_slash(
				array(
					'ID'           => $id,
					'post_content' => $content,
				)
			),
			true
		);
		if ( is_wp_error( $result ) ) {
			return $result;
		}
		Divi::mark_divi5( $id );
		$stored = self::raw_content( $id );
		if ( $stored !== $content ) {
			global $wpdb;
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery -- restores the exact previous bytes; wp_update_post would re-run the filter that changed them.
			$wpdb->update( $wpdb->posts, array( 'post_content' => $previous ), array( 'ID' => $id ) );
			clean_post_cache( $id );
			$hint = current_user_can( 'unfiltered_html' ) ? 'A content filter changed the markup.' : 'This user lacks unfiltered_html, so WordPress stripped part of the markup.';
			return new WP_Error(
				'mdw_dmcp_readback_mismatch',
				"The saved content did not match what was sent, so the write was reverted. $hint",
				array(
					'status'       => 422,
					'sent_bytes'   => strlen( $content ),
					'stored_bytes' => strlen( $stored ),
				)
			);
		}
		Divi::saved( $id );
		return true;
	}

	private static function write_result( int $id, ?int $snapshot_id ): array {
		$p = get_post( $id );
		return array(
			'id'          => $id,
			'checksum'    => Snapshots::checksum( self::raw_content( $id ) ),
			'snapshot_id' => $snapshot_id,
			'modified'    => mysql_to_rfc3339( $p->post_modified_gmt ),
			'link'        => (string) get_permalink( $p ),
		);
	}

	/** Shared guarded-write path for writes and restores. */
	/** @return array<string,mixed>|WP_Error */
	private static function guarded_write( int $id, string $content, string $expected, string $reason, ?callable $after = null, bool $check = true ) {
		if ( ! self::lock( $id ) ) {
			return new WP_Error( 'mdw_dmcp_locked', 'Another write to this post is in progress', array( 'status' => 409 ) );
		}
		try {
			$current = self::raw_content( $id );
			$actual  = Snapshots::checksum( $current );
			if ( ! hash_equals( $actual, $expected ) ) {
				return new WP_Error(
					'mdw_dmcp_conflict',
					'The post changed since it was read. Re-read and retry.',
					array(
						'status'   => 409,
						'checksum' => $actual,
					)
				);
			}
			if ( $current === $content ) {
				return self::write_result( $id, null ); // Nothing to change: no snapshot, no revision.
			}
			$snapshot_id = Snapshots::create( $id, $current, $reason );
			if ( is_wp_error( $snapshot_id ) ) {
				return $snapshot_id;
			}
			$stored = self::store( $id, $content, $current, $check );
			if ( is_wp_error( $stored ) ) {
				wp_delete_post( $snapshot_id, true );
				return $stored;
			}
			if ( $after ) {
				$after();
			}
			Divi::flush( $id );
			return self::write_result( $id, $snapshot_id );
		} finally {
			self::unlock( $id );
		}
	}

	// ---------- callbacks ----------

	public static function handshake(): array {
		return array(
			'plugin'    => VERSION,
			'wordpress' => get_bloginfo( 'version' ),
			'php'       => PHP_VERSION,
			'divi'      => Divi::version(),
			'divi5'     => Divi::has_divi5(),
			'site'      => home_url(),
			'user'      => wp_get_current_user()->user_login,
			'can'       => array(
				'unfiltered_html' => current_user_can( 'unfiltered_html' ),
				'manage_options'  => current_user_can( 'manage_options' ),
			),
			'types'     => self::allowed_types(),
		);
	}

	/** @return array<string,mixed>|WP_Error */
	public static function list_posts( WP_REST_Request $r ) {
		$status = (string) self::param( $r, 'status', 'any' );
		// An unknown status makes WP_Query drop its "own posts only" rule, so allow only real ones.
		if ( 'any' !== $status && ! in_array( $status, array( 'publish', 'draft', 'private', 'pending', 'future' ), true ) ) {
			return new WP_Error( 'mdw_dmcp_bad_status', 'status must be one of: any, publish, draft, private, pending, future', array( 'status' => 400 ) );
		}
		$q = new \WP_Query(
			array(
				'post_type'      => (string) self::param( $r, 'type', 'page' ),
				'post_status'    => 'any' === $status ? array( 'publish', 'draft', 'private', 'pending', 'future' ) : $status,
				's'              => (string) $r['search'],
				'posts_per_page' => min( 100, max( 1, (int) self::param( $r, 'per_page', 50 ) ) ),
				'paged'          => max( 1, (int) $r['page'] ),
				'orderby'        => 'modified',
				'order'          => 'DESC',
				'perm'           => 'editable',
			)
		);
		return array(
			'items' => array_map( array( self::class, 'summary' ), $q->posts ),
			'total' => (int) $q->found_posts,
			'pages' => (int) $q->max_num_pages,
		);
	}

	public static function get_post( WP_REST_Request $r ): array {
		$p       = get_post( (int) $r['id'] );
		$content = self::raw_content( $p->ID );
		return self::summary( $p ) + array(
			'content'  => $content,
			'checksum' => Snapshots::checksum( $content ),
		);
	}

	/** @return array<string,mixed>|WP_Error */
	public static function write_post( WP_REST_Request $r ) {
		$content = $r['content'];
		$valid   = self::validate_content( $content );
		if ( is_wp_error( $valid ) ) {
			return $valid;
		}
		$reason = (string) self::param( $r, 'reason', 'write' );
		return self::guarded_write( (int) $r['id'], $content, (string) $r['expected_checksum'], $reason );
	}

	/** @return array<string,mixed>|WP_Error */
	public static function create_post( WP_REST_Request $r ) {
		$content = $r['content'];
		$valid   = self::validate_content( $content );
		if ( is_wp_error( $valid ) ) {
			return $valid;
		}
		$status = in_array( $r['status'], array( 'draft', 'publish', 'private', 'pending' ), true ) ? $r['status'] : 'draft';
		$id     = wp_insert_post(
			wp_slash(
				array(
					'post_type'     => (string) self::param( $r, 'type', 'page' ),
					'post_title'    => sanitize_text_field( (string) $r['title'] ),
					// Draft until the content is stored and verified, so a
					// visitor never sees an empty published page.
					'post_status'   => 'draft',
					'post_content'  => '',
					// "blank" would hide the Theme Builder header and footer.
					'page_template' => 'page' === self::param( $r, 'type', 'page' ) ? 'default' : '',
				)
			),
			true
		);
		if ( is_wp_error( $id ) ) {
			return $id;
		}
		$stored = self::store( $id, $content, '' );
		if ( is_wp_error( $stored ) ) {
			wp_delete_post( $id, true );
			return $stored;
		}
		if ( 'draft' !== $status ) {
			// wp_update_post (not wp_publish_post) so WordPress also assigns the slug.
			$changed = wp_update_post(
				array(
					'ID'          => $id,
					'post_status' => $status,
				),
				true
			);
			if ( is_wp_error( $changed ) ) {
				return $changed;
			}
		}
		Divi::flush( $id );
		return self::write_result( $id, null );
	}

	public static function list_snapshots( WP_REST_Request $r ): array {
		return Snapshots::list_for( (int) $r['post_id'] );
	}

	/** @return array<string,mixed>|WP_Error */
	public static function restore_snapshot( WP_REST_Request $r ) {
		$snap = Snapshots::get( (int) $r['id'] );
		$id   = $snap['post_id'];
		if ( 'design' === $snap['kind'] ) {
			$res = Design::restore( $snap['meta'] );
			return is_wp_error( $res ) ? $res : array( 'kind' => 'design' ) + $res;
		}
		if ( 'fields' === $snap['kind'] ) {
			return Fields::restore( $snap['meta'] );
		}
		if ( 'meta' === $snap['kind'] ) {
			$provider = Seo::provider();
			$seo_keys = $provider ? array_intersect( array_keys( $snap['meta'] ), Seo::meta_keys() ) : array();
			if ( $seo_keys && ! Seo::can_edit_advanced( $provider['id'] ) ) {
				return new WP_Error( 'mdw_dmcp_seo_forbidden', 'Restoring SEO fields (which include canonical and noindex) needs the SEO plugin\'s advanced-settings permission.', array( 'status' => 403 ) );
			}
			// A meta snapshot (SEO fields): snapshot the current values, then put
			// the old ones back. The meta lock serializes this with seo_set, and
			// the undo snapshot keeps whatever is overwritten.
			if ( ! self::lock( "meta_{$id}" ) ) {
				return new WP_Error( 'mdw_dmcp_locked', 'Another SEO change to this post is in progress', array( 'status' => 409 ) );
			}
			try {
				$undo = Snapshots::create_meta( $id, array_keys( $snap['meta'] ), 'before restore of snapshot ' . (int) $r['id'] );
				if ( is_wp_error( $undo ) ) {
					return $undo;
				}
				foreach ( $snap['meta'] as $key => $value ) {
					null === $value ? delete_post_meta( $id, $key ) : update_post_meta( $id, $key, is_string( $value ) ? wp_slash( $value ) : $value );
				}
				clean_post_cache( $id );
			} finally {
				self::unlock( "meta_{$id}" );
			}
			return array(
				'id'          => $id,
				'kind'        => 'meta',
				'restored'    => array_keys( $snap['meta'] ),
				'snapshot_id' => $undo,
			) + Seo::get( $id );
		}
		return self::guarded_write(
			$id,
			$snap['content'],
			(string) $r['expected_checksum'],
			'before restore of snapshot ' . (int) $r['id'],
			static function () use ( $id, $snap ) {
				foreach ( $snap['meta'] as $key => $value ) {
					if ( in_array( $key, Divi::meta_keys(), true ) ) {
						'' === $value ? delete_post_meta( $id, $key ) : update_post_meta( $id, $key, $value );
					}
				}
			},
			false
		);
	}

	/**
	 * What restoring a snapshot would change, without changing anything.
	 * For page content: the outline lines that would disappear and appear,
	 * structure errors before and after, and the checksum to pass to restore,
	 * so the restore only runs if the page is still the one reviewed.
	 *
	 * @return array<string,mixed>
	 */
	public static function preview_snapshot( WP_REST_Request $r ): array {
		$sid  = (int) $r['id'];
		$snap = Snapshots::get( $sid );
		$id   = $snap['post_id'];
		$out  = array(
			'snapshot_id' => $sid,
			'post_id'     => $id,
			'kind'        => $snap['kind'],
		);
		if ( 'fields' === $snap['kind'] ) {
			return $out + array(
				'restores' => array_column( (array) ( $snap['meta']['previous'] ?? array() ), 'key' ),
				'trashes'  => (array) ( $snap['meta']['created'] ?? array() ),
				'note'     => 'Re-imports the SCF definitions saved in this snapshot and trashes the ones that import created. The current definitions are snapshotted first.',
			);
		}
		if ( 'design' === $snap['kind'] ) {
			return $out + array(
				'restores' => array_keys( $snap['meta'] ),
				'note'     => 'Restores the site-wide colors, variables and presets saved in this snapshot. The current ones are snapshotted first.',
			);
		}
		if ( 'meta' === $snap['kind'] ) {
			$changes = array();
			foreach ( $snap['meta'] as $key => $value ) {
				$now = get_post_meta( $id, $key, true );
				if ( (string) $now !== (string) $value ) {
					$changes[ $key ] = array(
						'now'   => $now,
						'after' => $value,
					);
				}
			}
			return $out + array(
				'changes' => $changes,
				'note'    => $changes ? 'Restores these SEO fields. The current values are snapshotted first.' : 'Nothing would change.',
			);
		}
		$current = self::raw_content( $id );
		$lines   = static function ( string $content ): array {
			try {
				$text = Tree::outline( Blocks::parse( $content ) );
			} catch ( \InvalidArgumentException $e ) {
				return array( '(markup does not parse)' );
			}
			// Paths shift when blocks move; compare what each line shows, not where.
			return array_map( static fn( $l ) => (string) preg_replace( '/^\s*[\d.]+ /', '', $l ), array_filter( explode( "\n", $text ) ) );
		};
		$diff    = static function ( array $a, array $b ): array {
			$left = array_count_values( $b );
			$only = array();
			foreach ( $a as $l ) {
				if ( ! empty( $left[ $l ] ) ) {
					--$left[ $l ];
				} else {
					$only[] = $l;
				}
			}
			return $only;
		};
		$errors  = static function ( string $content ): ?int {
			$catalog = Validator::catalog();
			if ( empty( $catalog['modules'] ) ) {
				return null;
			}
			try {
				$issues = Validator::validate( Blocks::parse( $content ), $catalog );
			} catch ( \InvalidArgumentException $e ) {
				return null;
			}
			return count( array_filter( $issues, static fn( $i ) => 'error' === $i['level'] ) );
		};
		$now     = $lines( $current );
		$then    = $lines( $snap['content'] );
		$removed = $diff( $now, $then );
		$added   = $diff( $then, $now );
		return $out + array(
			'checksum'     => Snapshots::checksum( $current ),
			'identical'    => $current === $snap['content'],
			'bytes'        => array(
				'now'   => strlen( $current ),
				'after' => strlen( $snap['content'] ),
			),
			'blocks'       => array(
				'now'   => count( $now ),
				'after' => count( $then ),
			),
			'errors'       => array(
				'now'   => $errors( $current ),
				'after' => $errors( $snap['content'] ),
			),
			'would_remove' => array_slice( $removed, 0, 30 ),
			'would_add'    => array_slice( $added, 0, 30 ),
			'more_changes' => max( 0, count( $removed ) - 30 ) + max( 0, count( $added ) - 30 ),
			'restore_with' => array(
				'restore'  => $sid,
				'checksum' => Snapshots::checksum( $current ),
			),
			'note'         => 'Pass restore_with to restore. It fails if the page changes after this preview, and the current page is snapshotted first, so the restore can be undone.',
		);
	}

	public static function design(): array {
		return Divi::design();
	}

	/** @return array<string,mixed>|WP_Error */
	public static function fields_list() {
		return Fields::list_definitions();
	}

	/** @return array<string,mixed>|WP_Error */
	public static function fields_export( WP_REST_Request $r ) {
		$keys = $r['keys'];
		$keys = is_string( $keys ) ? array_filter( explode( ',', $keys ) ) : ( is_array( $keys ) ? $keys : array() );
		return Fields::export( array_map( 'strval', $keys ) );
	}

	/** @return array<string,mixed>|WP_Error */
	public static function fields_import( WP_REST_Request $r ) {
		return Fields::import( $r['items'], false !== $r['dry_run'] && 'false' !== $r['dry_run'], (string) self::param( $r, 'reason', 'import' ) );
	}

	/** @return array<string,mixed>|WP_Error */
	public static function fields_values( WP_REST_Request $r ) {
		return Fields::values( (int) $r['id'] );
	}

	/** @return array<string,mixed>|WP_Error */
	public static function fields_set( WP_REST_Request $r ) {
		$id = (int) $r['id'];
		if ( ! self::lock( "meta_{$id}" ) ) {
			return new WP_Error( 'mdw_dmcp_locked', 'Another field or SEO change to this post is in progress', array( 'status' => 409 ) );
		}
		try {
			return Fields::set_values( $id, $r['values'], (string) $r['expected_checksum'], (string) self::param( $r, 'reason', 'set fields' ) );
		} finally {
			self::unlock( "meta_{$id}" );
		}
	}

	public static function flush( WP_REST_Request $r ): array {
		$target = $r['post_id'] ? (int) $r['post_id'] : 'all';
		return array(
			'flushed' => is_int( $target ) ? "post $target" : 'site',
			'via'     => Divi::flush( $target ),
		);
	}

	public static function render( WP_REST_Request $r ): array {
		$html = Divi::render( (int) $r['id'] );
		return array(
			'id'    => (int) $r['id'],
			'bytes' => strlen( $html ),
			'html'  => $html,
		);
	}

	/**
	 * Byte-for-byte copy (no parse/serialize round trip), with the page
	 * template, featured image, terms and Divi meta. Never copies SEO or other
	 * plugin meta, so the copy does not compete with the original in search.
	 */
	/** @return array<string,mixed>|WP_Error */
	public static function duplicate( WP_REST_Request $r ) {
		$source  = get_post( (int) $r['id'] );
		$content = self::raw_content( $source->ID );
		$status  = in_array( $r['status'], array( 'draft', 'publish', 'private', 'pending' ), true ) ? $r['status'] : 'draft';
		$title   = $r['title'] ? sanitize_text_field( (string) $r['title'] ) : $source->post_title . ' (copy)';
		$id      = wp_insert_post(
			wp_slash(
				array(
					'post_type'    => $source->post_type,
					'post_title'   => $title,
					'post_status'  => 'draft', // Status is set once the copy is stored.
					'post_parent'  => $source->post_parent,
					'menu_order'   => $source->menu_order,
					'post_excerpt' => $source->post_excerpt,
					'post_content' => '',
				)
			),
			true
		);
		if ( is_wp_error( $id ) ) {
			return $id;
		}
		// A byte-for-byte copy adds no errors the source did not have, so it is
		// not re-validated (a page with old problems can still be copied).
		$stored = self::store( $id, $content, '', false );
		if ( ! is_wp_error( $stored ) && 'draft' !== $status ) {
			$stored = wp_update_post(
				array(
					'ID'          => $id,
					'post_status' => $status,
				),
				true
			);
		}
		if ( is_wp_error( $stored ) ) {
			wp_delete_post( $id, true );
			return $stored;
		}
		foreach ( array_merge( array( '_wp_page_template', '_thumbnail_id' ), Divi::meta_keys() ) as $key ) {
			$value = get_post_meta( $source->ID, $key, true );
			if ( '' !== $value ) {
				update_post_meta( $id, $key, $value );
			}
		}
		foreach ( get_object_taxonomies( $source->post_type ) as $taxonomy ) {
			$terms = wp_get_object_terms( $source->ID, $taxonomy, array( 'fields' => 'ids' ) );
			if ( ! is_wp_error( $terms ) && $terms ) {
				wp_set_object_terms( $id, $terms, $taxonomy );
			}
		}
		Divi::flush( $id );
		return self::write_result( $id, null ) + array( 'source_id' => $source->ID );
	}

	/** @return array<int, array<string, mixed>>|WP_Error */
	public static function library_list( WP_REST_Request $r ) {
		if ( ! Library::available() ) {
			return new WP_Error( 'mdw_dmcp_no_library', 'The Divi Library is not available (is Divi active?).', array( 'status' => 501 ) );
		}
		return Library::list_items( (string) self::param( $r, 'type', '' ), (string) self::param( $r, 'scope', '' ), (string) self::param( $r, 'search', '' ) );
	}

	/**
	 * Save new Divi markup to the library through the same guarded store as pages.
	 *
	 * @return array<string, mixed>|WP_Error
	 */
	public static function library_save( WP_REST_Request $r ) {
		if ( ! Library::available() ) {
			return new WP_Error( 'mdw_dmcp_no_library', 'The Divi Library is not available (is Divi active?).', array( 'status' => 501 ) );
		}
		$content = $r['content'];
		$valid   = self::validate_content( $content );
		if ( is_wp_error( $valid ) ) {
			return $valid;
		}
		$title = sanitize_text_field( (string) $r['name'] );
		if ( '' === $title ) {
			return new WP_Error( 'mdw_dmcp_bad_library', 'name is required.', array( 'status' => 400 ) );
		}
		$id = wp_insert_post(
			array(
				'post_type'    => Library::POST_TYPE,
				'post_title'   => $title,
				'post_status'  => 'draft',
				'post_content' => '',
			),
			true
		);
		if ( is_wp_error( $id ) ) {
			return $id;
		}
		$cats   = $r['categories'];
		$tagged = Library::tag(
			$id,
			(string) $r['layout_type'],
			(string) self::param( $r, 'scope', 'non_global' ),
			(string) self::param( $r, 'width', 'regular' ),
			(string) self::param( $r, 'module', '' ),
			is_array( $cats ) ? $cats : array()
		);
		$stored = is_wp_error( $tagged ) ? $tagged : self::store( $id, $content, '' );
		if ( is_wp_error( $stored ) ) {
			wp_delete_post( $id, true );
			return $stored;
		}
		$published = wp_update_post(
			array(
				'ID'          => $id,
				'post_status' => 'publish',
			),
			true
		);
		if ( is_wp_error( $published ) ) {
			wp_delete_post( $id, true );
			return $published;
		}
		$post = get_post( $id );
		return self::write_result( $id, null ) + ( $post ? array( 'item' => Library::item( $post ) ) : array() );
	}

	public static function tb_list(): array {
		return array(
			'available' => ThemeBuilder::available(),
			'templates' => ThemeBuilder::list_templates(),
		);
	}

	/** @return array<string,mixed>|WP_Error */
	public static function tb_save( WP_REST_Request $r ) {
		$args = $r->get_json_params();
		return ThemeBuilder::save_template( is_array( $args ) ? $args : array() );
	}

	public static function schema(): array {
		return Schema::catalog();
	}

	public static function seo_get( WP_REST_Request $r ): array {
		return array( 'id' => (int) $r['id'] ) + Seo::get( (int) $r['id'] );
	}

	/** @return array<string,mixed>|WP_Error */
	public static function seo_set( WP_REST_Request $r ) {
		$fields = $r['fields'];
		if ( ! is_array( $fields ) || ! $fields ) {
			return new WP_Error( 'mdw_dmcp_bad_seo_field', 'fields must be an object with at least one of: ' . implode( ', ', Seo::FIELDS ), array( 'status' => 400 ) );
		}
		$id = (int) $r['id'];
		if ( ! self::lock( "meta_{$id}" ) ) {
			return new WP_Error( 'mdw_dmcp_locked', 'Another SEO change to this post is in progress', array( 'status' => 409 ) );
		}
		try {
			$res = Seo::set( $id, $fields, (string) self::param( $r, 'reason', 'seo update' ) );
		} finally {
			self::unlock( "meta_{$id}" );
		}
		return is_wp_error( $res ) ? $res : array( 'id' => $id ) + $res;
	}

	/** @return array<string,mixed>|WP_Error */
	public static function design_set( WP_REST_Request $r ) {
		$colors    = $r['colors'];
		$variables = $r['variables'];
		if ( ( null !== $colors && ! is_array( $colors ) ) || ( null !== $variables && ! is_array( $variables ) ) || ( null === $colors && null === $variables ) ) {
			return new WP_Error( 'mdw_dmcp_bad_design', 'Send colors and/or variables as objects.', array( 'status' => 400 ) );
		}
		return Design::write( $colors, $variables, (string) self::param( $r, 'reason', 'design update' ) );
	}

	/** @return array<string,mixed> */
	public static function presets_list( WP_REST_Request $r ): array {
		return Presets::summary( (string) self::param( $r, 'module', '' ) );
	}

	/** @return array<string,mixed> */
	public static function presets_used( WP_REST_Request $r ): array {
		return Presets::used_in( self::raw_content( (int) $r['id'] ) );
	}

	/** @return array<string,mixed>|WP_Error */
	public static function presets_import( WP_REST_Request $r ) {
		$presets = $r['presets'];
		if ( ! is_array( $presets ) || ! $presets ) {
			return new WP_Error( 'mdw_dmcp_bad_presets', 'Send presets as an object.', array( 'status' => 400 ) );
		}
		return Presets::import( $presets, (string) self::param( $r, 'reason', 'preset import' ) );
	}

	/** @return array<string,mixed>|WP_Error */
	public static function presets_update( WP_REST_Request $r ) {
		$kind = (string) self::param( $r, 'kind', 'module' );
		if ( ! in_array( $kind, array( 'module', 'group' ), true ) ) {
			return new WP_Error( 'mdw_dmcp_bad_presets', 'kind is module or group.', array( 'status' => 400 ) );
		}
		$patch = $r['attrs'];
		return Presets::update(
			$kind,
			(string) $r['name'],
			(string) $r['id'],
			is_array( $patch ) ? $patch : null,
			null === $r['label'] ? null : (string) $r['label'],
			(bool) $r['make_default'],
			(string) self::param( $r, 'reason', 'preset update' )
		);
	}
}
