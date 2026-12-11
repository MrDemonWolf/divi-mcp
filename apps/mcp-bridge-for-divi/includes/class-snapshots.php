<?php
/**
 * Automatic snapshots: every write stores the previous content first.
 *
 * Stored as a private post type (queryable, never autoloaded). The content goes
 * in post meta, not post_content, so KSES never touches the saved bytes.
 *
 * @package   MrDemonWolf\DiviMcp
 * @copyright 2026 MrDemonWolf, Inc.
 * @license   GPL-3.0-or-later
 */

namespace MrDemonWolf\DiviMcp;

defined( 'ABSPATH' ) || exit;

final class Snapshots {

	public const POST_TYPE = 'mdw_dmcp_snapshot';
	public const CRON_HOOK = 'mdw_dmcp_prune_snapshots';

	public static function register_post_type(): void {
		register_post_type(
			self::POST_TYPE,
			array(
				'public'       => false,
				'show_ui'      => false,
				'show_in_rest' => false,
				'rewrite'      => false,
				'query_var'    => false,
				'supports'     => array( 'title' ),
				'label'        => 'Divi MCP snapshots',
			)
		);
	}

	public static function checksum( string $content ): string {
		return hash( 'sha256', $content );
	}

	/** @return int|\WP_Error Snapshot id. */
	public static function create( int $post_id, string $content, string $reason ) {
		$meta = array();
		foreach ( Divi::meta_keys() as $key ) {
			$meta[ $key ] = get_post_meta( $post_id, $key, true );
		}
		$id = wp_insert_post(
			array(
				'post_type'   => self::POST_TYPE,
				'post_status' => 'private',
				'post_parent' => $post_id,
				'post_title'  => mb_substr( sanitize_text_field( $reason ), 0, 200 ),
				'post_author' => get_current_user_id(),
			),
			true
		);
		if ( is_wp_error( $id ) ) {
			return $id;
		}
		add_post_meta( $id, '_mdw_dmcp_content', wp_slash( $content ), true );
		add_post_meta( $id, '_mdw_dmcp_checksum', self::checksum( $content ), true );
		add_post_meta( $id, '_mdw_dmcp_meta', wp_slash( wp_json_encode( $meta ) ), true );
		return $id;
	}

	/**
	 * Snapshot a set of post meta keys (e.g. SEO fields) instead of content.
	 * Absent keys are recorded as null so a restore deletes them again.
	 *
	 * @return int|\WP_Error Snapshot id.
	 */
	public static function create_meta( int $post_id, array $keys, string $reason ) {
		$values = array();
		foreach ( $keys as $key ) {
			$values[ $key ] = metadata_exists( 'post', $post_id, $key ) ? get_post_meta( $post_id, $key, true ) : null;
		}
		$id = wp_insert_post(
			array(
				'post_type'   => self::POST_TYPE,
				'post_status' => 'private',
				'post_parent' => $post_id,
				'post_title'  => mb_substr( sanitize_text_field( $reason ), 0, 200 ),
				'post_author' => get_current_user_id(),
			),
			true
		);
		if ( is_wp_error( $id ) ) {
			return $id;
		}
		add_post_meta( $id, '_mdw_dmcp_kind', 'meta', true );
		add_post_meta( $id, '_mdw_dmcp_meta', wp_slash( wp_json_encode( $values ) ), true );
		return $id;
	}

	/**
	 * Site-wide snapshot of global colors and variables (post_parent 0).
	 *
	 * @param array<string,mixed> $state As returned by Design::current().
	 * @return int|\WP_Error Snapshot id.
	 */
	public static function create_design( array $state, string $reason ) {
		return self::create_site( 'design', $state, $reason );
	}

	/**
	 * Site-wide snapshot of some kind ("design", "fields"), post_parent 0.
	 *
	 * @param array<string,mixed> $state What a restore needs.
	 * @return int|\WP_Error Snapshot id.
	 */
	public static function create_site( string $kind, array $state, string $reason ) {
		$id = wp_insert_post(
			array(
				'post_type'   => self::POST_TYPE,
				'post_status' => 'private',
				'post_parent' => 0,
				'post_title'  => mb_substr( sanitize_text_field( $reason ), 0, 200 ),
				'post_author' => get_current_user_id(),
			),
			true
		);
		if ( is_wp_error( $id ) ) {
			return $id;
		}
		add_post_meta( $id, '_mdw_dmcp_kind', $kind, true );
		add_post_meta( $id, '_mdw_dmcp_meta', wp_slash( wp_json_encode( $state ) ), true );
		return $id;
	}

	private static function kind_of( int $snapshot_id ): string {
		$kind = (string) get_post_meta( $snapshot_id, '_mdw_dmcp_kind', true );
		return '' === $kind ? 'content' : $kind;
	}

	public static function list_for( int $post_id ): array {
		$posts = get_posts(
			array(
				'post_type'      => self::POST_TYPE,
				'post_status'    => 'private',
				'post_parent'    => $post_id,
				'posts_per_page' => 50,
				'orderby'        => 'ID',
				'order'          => 'DESC',
			)
		);
		return array_map(
			static function ( \WP_Post $p ) {
				$author = get_userdata( (int) $p->post_author );
				return array(
					'id'       => $p->ID,
					'post_id'  => $p->post_parent,
					'date'     => mysql_to_rfc3339( $p->post_date_gmt ),
					'kind'     => self::kind_of( $p->ID ),
					'reason'   => $p->post_title,
					'user'     => $author ? $author->user_login : '',
					'checksum' => (string) get_post_meta( $p->ID, '_mdw_dmcp_checksum', true ),
					'bytes'    => strlen( (string) get_post_meta( $p->ID, '_mdw_dmcp_content', true ) ),
				);
			},
			$posts
		);
	}

	/** @return array{post_id:int,kind:string,content:string,meta:array<string,mixed>}|null */
	public static function get( int $snapshot_id ): ?array {
		$p = get_post( $snapshot_id );
		if ( ! $p || self::POST_TYPE !== $p->post_type ) {
			return null;
		}
		$meta = json_decode( (string) get_post_meta( $snapshot_id, '_mdw_dmcp_meta', true ), true );
		return array(
			'post_id' => (int) $p->post_parent,
			'kind'    => self::kind_of( $snapshot_id ),
			'content' => (string) get_post_meta( $snapshot_id, '_mdw_dmcp_content', true ),
			'meta'    => is_array( $meta ) ? $meta : array(),
		);
	}

	/**
	 * Keep the newest `keep` snapshots per post, and anything younger than
	 * `max_age_days`, but never fewer than `min_keep`.
	 */
	public static function prune(): void {
		global $wpdb;
		$keep     = (int) apply_filters( 'mdw_dmcp_snapshot_keep', 25 );
		$min_keep = (int) apply_filters( 'mdw_dmcp_snapshot_min_keep', 5 );
		$max_age  = (int) apply_filters( 'mdw_dmcp_snapshot_max_age_days', 30 );
		$cutoff   = gmdate( 'Y-m-d H:i:s', time() - $max_age * DAY_IN_SECONDS );

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- daily cron over a private post type; IDs only.
		$parents = $wpdb->get_col( $wpdb->prepare( "SELECT DISTINCT post_parent FROM {$wpdb->posts} WHERE post_type = %s", self::POST_TYPE ) );
		foreach ( $parents as $parent ) {
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- see above.
			$rows = $wpdb->get_results(
				$wpdb->prepare( "SELECT ID, post_date_gmt FROM {$wpdb->posts} WHERE post_type = %s AND post_parent = %d ORDER BY ID DESC", self::POST_TYPE, $parent )
			);
			foreach ( $rows as $i => $row ) {
				if ( $i >= $keep || ( $i >= $min_keep && $row->post_date_gmt < $cutoff ) ) {
					wp_delete_post( (int) $row->ID, true );
				}
			}
		}
	}
}
