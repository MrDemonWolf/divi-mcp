<?php
/**
 * Execute callbacks for the divi-mcp abilities.
 *
 * Each one mirrors a tool in apps/mcp/src/tools/*.ts and goes through the same
 * plugin code the REST routes use (Rest callbacks, guarded writes, snapshots,
 * Design, Presets, Seo, ThemeBuilder, Library, Divi::flush). Parsing, tree
 * edits and validation run in PHP (Blocks, Tree, Validator).
 *
 * @package   MrDemonWolf\DiviMcp
 * @author    MrDemonWolf, Inc.
 * @copyright 2026 MrDemonWolf, Inc.
 * @license   GPL-3.0-or-later
 */

namespace MrDemonWolf\DiviMcp;

use WP_Error;
use WP_REST_Request;

defined( 'ABSPATH' ) || exit;

/**
 * Ability implementations.
 */
final class Tools {

	/**
	 * A REST request carrying these parameters, for calling the Rest callbacks directly.
	 *
	 * @param array<string, mixed> $params Parameters; nulls are left out.
	 * @return WP_REST_Request<array<string, mixed>>
	 */
	public static function req( array $params ): WP_REST_Request {
		$r = new WP_REST_Request();
		foreach ( $params as $key => $value ) {
			if ( null !== $value ) {
				$r->set_param( $key, $value );
			}
		}
		return $r;
	}

	/**
	 * Run a callback, turning exceptions into WP_Error.
	 *
	 * @param callable $callback Callback.
	 * @return mixed
	 */
	public static function run( callable $callback ) {
		try {
			$result = $callback();
			// MCP structured content must be a JSON object: wrap lists and empty arrays.
			return is_array( $result ) && ( array() === $result || Json::is_list( $result ) ) ? array( 'result' => $result ) : $result;
		} catch ( \Throwable $e ) {
			return new WP_Error( 'mdw_dmcp_error', $e->getMessage(), array( 'status' => 400 ) );
		}
	}

	/**
	 * A post with its raw content and checksum.
	 *
	 * @param int $id Post id.
	 * @return array<string, mixed>
	 */
	private static function post( int $id ): array {
		return Rest::get_post( self::req( array( 'id' => $id ) ) );
	}

	/**
	 * Write through the guarded REST path (checksum, lock, snapshot, read-back).
	 *
	 * @param int    $id       Post id.
	 * @param string $content  New content.
	 * @param string $checksum Expected checksum.
	 * @param string $reason   Snapshot note.
	 * @return array<string, mixed>|WP_Error
	 */
	private static function write( int $id, string $content, string $checksum, string $reason ) {
		return Rest::write_post(
			self::req(
				array(
					'id'                => $id,
					'content'           => $content,
					'expected_checksum' => $checksum,
					'reason'            => $reason,
				)
			)
		);
	}

	/**
	 * The "changed since you read it" refusal.
	 *
	 * @param int    $id       Post id.
	 * @param string $checksum Current checksum.
	 * @param string $action   "editing", "saving" or "inserting".
	 */
	private static function stale( int $id, string $checksum, string $action ): WP_Error {
		return new WP_Error( 'mdw_dmcp_conflict', "Page #$id changed since you read it (checksum is now $checksum). Re-read before $action.", array( 'status' => 409 ) );
	}

	/**
	 * Input value or null.
	 *
	 * @param array<string, mixed> $a   Input.
	 * @param string               $key Key.
	 * @return mixed
	 */
	private static function arg( array $a, string $key ) {
		return $a[ $key ] ?? null;
	}

	// ---------- site ----------

	/**
	 * Plugin, WordPress and Divi versions for this site.
	 *
	 * @return array<string, mixed>
	 */
	public static function handshake(): array {
		return Rest::handshake() + array( 'mcp_adapter' => defined( 'WP_MCP_VERSION' ) ? (string) constant( 'WP_MCP_VERSION' ) : null );
	}

	// ---------- pages ----------

	/**
	 * List pages, posts, projects or layouts.
	 *
	 * @param array<string, mixed> $a Input.
	 * @return array<string, mixed>|WP_Error
	 */
	public static function page_list( array $a ) {
		return Rest::list_posts(
			self::req(
				array(
					'type'     => self::arg( $a, 'type' ),
					'search'   => self::arg( $a, 'search' ),
					'status'   => self::arg( $a, 'status' ),
					'page'     => self::arg( $a, 'page' ),
					'per_page' => 50,
				)
			)
		);
	}

	/**
	 * Read a page: outline, node, markup, rendered or validate.
	 *
	 * @param array<string, mixed> $a Input.
	 * @return array<string, mixed>|WP_Error
	 */
	public static function page_get( array $a ) {
		$post = self::post( (int) $a['id'] );
		$head = "#{$post['id']} \"{$post['title']}\" ({$post['type']}, {$post['status']}) checksum={$post['checksum']}";
		$view = (string) ( $a['view'] ?? 'outline' );
		$path = isset( $a['path'] ) ? (string) $a['path'] : null;
		$out  = array(
			'id'       => $post['id'],
			'title'    => $post['title'],
			'type'     => $post['type'],
			'status'   => $post['status'],
			'checksum' => $post['checksum'],
			'view'     => $view,
		);
		if ( 'markup' === $view ) {
			return $out + array( 'text' => "$head\n\n{$post['content']}" );
		}
		if ( 'rendered' === $view ) {
			$r       = self::render_as_get( (int) $a['id'] );
			$visible = self::visible_text( (string) $r['html'] );
			$more    = Json::js_length( $visible ) > 6000 ? "\n…" : '';
			return $out + array( 'text' => "$head\nrendered {$r['bytes']} bytes of HTML; visible text:\n\n" . Json::js_head( $visible, 6000 ) . $more );
		}
		$doc = Blocks::parse( $post['content'] );
		if ( 'validate' === $view ) {
			$catalog = Validator::catalog();
			$issues  = Validator::validate( $doc, $catalog );
			$errors  = count( array_filter( $issues, static fn( $i ) => 'error' === $i['level'] ) );
			$divi    = null === $catalog['divi'] ? 'null' : (string) $catalog['divi'];
			$report  = Validator::format_issues( $issues, 60 );
			return $out + array( 'text' => "$head\nDivi $divi: $errors error(s), " . ( count( $issues ) - $errors ) . " warning(s)\n\n" . ( '' !== $report ? $report : 'No problems found.' ) );
		}
		if ( 'node' === $view ) {
			if ( null === $path || '' === $path ) {
				return new WP_Error( 'mdw_dmcp_bad_request', 'view=node needs a path', array( 'status' => 400 ) );
			}
			$b = Tree::resolve( $doc, $path );
			return $out + array( 'text' => "$head\npath=$path module={$b->name}\nattrs=" . Json::encode( $b->attrs, 1 ) . "\n\nmarkup:\n" . Blocks::serialize_block( $b ) );
		}
		$depth   = isset( $a['depth'] ) ? (int) $a['depth'] : null;
		$outline = Tree::outline( $doc, $depth, $path );
		return $out + array( 'text' => "$head\n\n" . ( '' !== $outline ? $outline : '(empty page)' ) );
	}

	/**
	 * Render through the REST render callback as a GET request would.
	 *
	 * MCP over HTTP always POSTs, and Divi's BlockParser treats any POST/PUT/PATCH
	 * REST request as a save, so it leaves divi/global-layout references
	 * unexpanded. The REST render route is a GET; present the method as GET for
	 * the duration of the render only, so both paths render the same page.
	 *
	 * @param int $id Post id.
	 * @return array<string, mixed>
	 */
	private static function render_as_get( int $id ): array {
		// phpcs:ignore WordPress.Security.ValidatedSanitizedInput.InputNotSanitized, WordPress.Security.ValidatedSanitizedInput.MissingUnslash -- saved and put back unchanged, never used.
		$method                    = $_SERVER['REQUEST_METHOD'] ?? null;
		$_SERVER['REQUEST_METHOD'] = 'GET';
		try {
			return Rest::render( self::req( array( 'id' => $id ) ) );
		} finally {
			if ( null === $method ) {
				unset( $_SERVER['REQUEST_METHOD'] );
			} else {
				$_SERVER['REQUEST_METHOD'] = $method;
			}
		}
	}

	/**
	 * Visible text of rendered HTML, as apps/mcp/src/tools/pages.ts computes it.
	 *
	 * @param string $html HTML.
	 */
	public static function visible_text( string $html ): string {
		$s = self::strip_scripts( $html );
		$s = (string) preg_replace( '/<\/(p|h[1-6]|li|div|section|a)>/i', "\n", $s );
		$s = (string) preg_replace( '/<[^>]+>/', ' ', $s );
		$s = str_replace( '&nbsp;', ' ', $s );
		$s = (string) preg_replace( '/[ \t]+/', ' ', $s );
		$t = preg_replace( '/\n' . Json::WS . '*\n+/u', "\n", $s );
		$s = null === $t ? (string) preg_replace( '/\n\s*\n+/', "\n", $s ) : $t;
		return Json::js_trim( $s );
	}

	/**
	 * Remove script and style blocks with indexOf scans (no backtracking regex).
	 *
	 * @param string $html HTML.
	 */
	public static function strip_scripts( string $html ): string {
		$lower = strtolower( $html );
		$out   = '';
		$pos   = 0;
		for ( ;; ) {
			$s = strpos( $lower, '<script', $pos );
			$t = strpos( $lower, '<style', $pos );
			if ( false === $s && false === $t ) {
				break;
			}
			$start = false === $s ? $t : ( false === $t ? $s : min( $s, $t ) );
			$tag   = $start === $s ? '</script' : '</style';
			$close = strpos( $lower, $tag, $start );
			$out  .= substr( $html, $pos, $start - $pos ) . ' ';
			if ( false === $close ) {
				return $out; // Unclosed: drop the rest, it is not visible text.
			}
			$gt  = strpos( $lower, '>', $close );
			$pos = false === $gt ? strlen( $html ) : $gt + 1;
		}
		return $out . substr( $html, $pos );
	}

	/**
	 * Find blocks by module, label or text.
	 *
	 * @param array<string, mixed> $a Input.
	 * @return array<string, mixed>
	 */
	public static function page_find( array $a ): array {
		$post = self::post( (int) $a['id'] );
		return array(
			'checksum' => $post['checksum'],
			'hits'     => Tree::find(
				Blocks::parse( $post['content'] ),
				isset( $a['module'] ) ? (string) $a['module'] : null,
				isset( $a['label'] ) ? (string) $a['label'] : null,
				isset( $a['text'] ) ? (string) $a['text'] : null
			),
		);
	}

	/**
	 * Check each op has the fields its kind needs (the TS server's zod union).
	 *
	 * @param array<int, mixed> $ops Ops.
	 * @return true|WP_Error
	 */
	private static function check_ops( array $ops ) {
		$need = array(
			'set_attrs' => array( 'path', 'patch' ),
			'insert'    => array( 'parent', 'markup' ),
			'replace'   => array( 'path', 'markup' ),
			'remove'    => array( 'path' ),
			'move'      => array( 'path', 'parent' ),
		);
		foreach ( array_values( $ops ) as $n => $op ) {
			$kind = is_array( $op ) ? (string) ( $op['op'] ?? '' ) : '';
			if ( ! isset( $need[ $kind ] ) ) {
				return new WP_Error( 'mdw_dmcp_bad_op', "op #$n: op must be one of set_attrs, insert, replace, remove, move", array( 'status' => 400 ) );
			}
			foreach ( $need[ $kind ] as $field ) {
				if ( ! isset( $op[ $field ] ) ) {
					return new WP_Error( 'mdw_dmcp_bad_op', "op #$n ($kind) needs $field", array( 'status' => 400 ) );
				}
			}
			if ( 'set_attrs' === $kind && ! is_array( $op['patch'] ) ) {
				return new WP_Error( 'mdw_dmcp_bad_op', "op #$n (set_attrs): patch must be an object", array( 'status' => 400 ) );
			}
		}
		return true;
	}

	/**
	 * Edit a page with ordered ops; refuses edits that add validation errors.
	 *
	 * @param array<string, mixed> $a Input.
	 * @return array<string, mixed>|WP_Error
	 */
	public static function page_edit( array $a ) {
		$id    = (int) $a['id'];
		$ops   = (array) $a['ops'];
		$valid = self::check_ops( $ops );
		if ( is_wp_error( $valid ) ) {
			return $valid;
		}
		$post = self::post( $id );
		if ( $post['checksum'] !== $a['checksum'] ) {
			return self::stale( $id, $post['checksum'], 'editing' );
		}
		$doc        = Blocks::parse( $post['content'] );
		$log        = Tree::apply_ops( $doc, Abilities::raw_patches( $ops ) );
		$next       = Blocks::serialize( $doc );
		$validation = Validator::guard( Blocks::parse( $post['content'] ), Blocks::parse( $next ) );
		if ( is_wp_error( $validation ) ) {
			return $validation;
		}
		if ( ! empty( $a['dry_run'] ) ) {
			return array(
				'dry_run'      => true,
				'log'          => $log,
				'validation'   => $validation,
				'bytes_before' => Json::js_length( $post['content'] ),
				'bytes_after'  => Json::js_length( $next ),
			);
		}
		if ( $next === $post['content'] ) {
			return array(
				'unchanged' => true,
				'log'       => $log,
				'checksum'  => $post['checksum'],
			);
		}
		$reason = isset( $a['reason'] ) ? (string) $a['reason'] : Json::js_head( implode( '; ', $log ), 200 );
		$res    = self::write( $id, $next, (string) $a['checksum'], $reason );
		if ( is_wp_error( $res ) ) {
			return $res;
		}
		return array( 'log' => $log ) + $res + array( 'validation' => $validation );
	}

	/**
	 * Replace a page's whole markup.
	 *
	 * @param array<string, mixed> $a Input.
	 * @return array<string, mixed>|WP_Error
	 */
	public static function page_write( array $a ) {
		$markup     = Blocks::ensure_placeholder( (string) $a['markup'] );
		$current    = self::post( (int) $a['id'] );
		$validation = Validator::guard( Blocks::parse( $current['content'] ), Blocks::parse( $markup ) );
		if ( is_wp_error( $validation ) ) {
			return $validation;
		}
		$res = self::write( (int) $a['id'], $markup, (string) $a['checksum'], isset( $a['reason'] ) ? (string) $a['reason'] : 'full write' );
		return is_wp_error( $res ) ? $res : $res + array( 'validation' => $validation );
	}

	/**
	 * Create a page from markup, or duplicate one with from_id.
	 *
	 * @param array<string, mixed> $a Input.
	 * @return array<string, mixed>|WP_Error
	 */
	public static function page_create( array $a ) {
		if ( isset( $a['from_id'] ) ) {
			if ( isset( $a['markup'] ) ) {
				return new WP_Error( 'mdw_dmcp_bad_request', 'Pass either markup or from_id, not both', array( 'status' => 400 ) );
			}
			return Rest::duplicate(
				self::req(
					array(
						'id'     => (int) $a['from_id'],
						'title'  => self::arg( $a, 'title' ),
						'status' => $a['status'] ?? 'draft',
					)
				)
			);
		}
		if ( ! isset( $a['markup'] ) || empty( $a['title'] ) ) {
			return new WP_Error( 'mdw_dmcp_bad_request', 'New pages need title and markup (or use from_id to duplicate)', array( 'status' => 400 ) );
		}
		$markup     = Blocks::ensure_placeholder( (string) $a['markup'] );
		$validation = Validator::guard( null, Blocks::parse( $markup ) );
		if ( is_wp_error( $validation ) ) {
			return $validation;
		}
		$res = Rest::create_post(
			self::req(
				array(
					'title'   => (string) $a['title'],
					'type'    => $a['type'] ?? 'page',
					'status'  => $a['status'] ?? 'draft',
					'content' => $markup,
				)
			)
		);
		return is_wp_error( $res ) ? $res : array( 'validation' => $validation ) + $res;
	}

	/**
	 * List or restore snapshots.
	 *
	 * @param array<string, mixed> $a Input.
	 * @return array<string, mixed>|WP_Error
	 */
	public static function snapshots( array $a ) {
		$id   = (int) $a['id'];
		$list = Rest::list_snapshots( self::req( array( 'post_id' => $id ) ) );
		if ( isset( $a['preview'] ) ) {
			$pid = (int) $a['preview'];
			if ( ! in_array( $pid, array_map( static fn( $s ) => (int) $s['id'], $list ), true ) ) {
				return new WP_Error( 'mdw_dmcp_bad_request', "Snapshot $pid does not belong to post $id", array( 'status' => 400 ) );
			}
			return Rest::preview_snapshot( self::req( array( 'id' => $pid ) ) );
		}
		$which = isset( $a['restore'] ) ? (int) $a['restore'] : null;
		if ( null === $which ) {
			return array( 'snapshots' => $list );
		}
		$snap = null;
		foreach ( $list as $s ) {
			if ( (int) $s['id'] === $which ) {
				$snap = $s;
			}
		}
		if ( ! $snap ) {
			return new WP_Error( 'mdw_dmcp_bad_request', "Snapshot $which does not belong to post $id", array( 'status' => 400 ) );
		}
		// SEO (meta) snapshots restore fields only; content snapshots need the page checksum.
		if ( 'content' === ( $snap['kind'] ?? 'content' ) && empty( $a['checksum'] ) ) {
			return new WP_Error( 'mdw_dmcp_bad_request', "restore needs the page's current checksum (from divi-mcp-page-get)", array( 'status' => 400 ) );
		}
		return Rest::restore_snapshot(
			self::req(
				array(
					'id'                => $which,
					'expected_checksum' => self::arg( $a, 'checksum' ),
				)
			)
		);
	}

	// ---------- design ----------

	/**
	 * Read colors, variables and presets.
	 *
	 * @param array<string, mixed> $a Input.
	 * @return array<string, mixed>
	 */
	public static function design_get( array $a ): array {
		$d       = Rest::design();
		$section = (string) ( $a['section'] ?? 'all' );
		return 'all' === $section ? $d : array( $section => $d[ $section ] ?? null );
	}

	/**
	 * Write colors and variables through Divi's GlobalData API.
	 *
	 * @param array<string, mixed> $a Input.
	 * @return array<string, mixed>|WP_Error
	 */
	public static function design_set( array $a ) {
		if ( empty( $a['colors'] ) && empty( $a['variables'] ) ) {
			return new WP_Error( 'mdw_dmcp_bad_design', 'Pass colors and/or variables.', array( 'status' => 400 ) );
		}
		$res = Rest::design_set(
			self::req(
				array(
					'colors'    => self::arg( $a, 'colors' ),
					'variables' => self::arg( $a, 'variables' ),
					'reason'    => self::arg( $a, 'reason' ),
				)
			)
		);
		if ( is_wp_error( $res ) ) {
			return $res;
		}
		return array(
			'snapshot_id' => $res['snapshot_id'] ?? null,
			'undo'        => 'divi-mcp-snapshots id=0 restore=' . ( $res['snapshot_id'] ?? '' ),
			'colors'      => $res['colors'] ?? null,
			'variables'   => $res['variables'] ?? null,
		);
	}

	/**
	 * List, import or update presets.
	 *
	 * @param array<string, mixed> $a Input.
	 * @return array<string, mixed>|WP_Error
	 */
	public static function presets( array $a ) {
		$action = (string) $a['action'];
		if ( 'list' === $action ) {
			return Rest::presets_list( self::req( array( 'module' => self::arg( $a, 'module' ) ) ) );
		}
		if ( 'import' === $action ) {
			if ( empty( $a['presets'] ) ) {
				return new WP_Error( 'mdw_dmcp_bad_presets', 'import needs presets', array( 'status' => 400 ) );
			}
			return Rest::presets_import(
				self::req(
					array(
						'presets' => $a['presets'],
						'reason'  => $a['reason'] ?? 'preset import',
					)
				)
			);
		}
		if ( empty( $a['module'] ) || empty( $a['id'] ) ) {
			return new WP_Error( 'mdw_dmcp_bad_presets', 'update needs module (the module name) and id', array( 'status' => 400 ) );
		}
		return Rest::presets_update(
			self::req(
				array(
					'kind'         => $a['kind'] ?? 'module',
					'name'         => $a['module'],
					'id'           => $a['id'],
					'attrs'        => self::arg( $a, 'attrs' ),
					'label'        => self::arg( $a, 'label' ),
					'make_default' => self::arg( $a, 'make_default' ),
					'reason'       => self::arg( $a, 'reason' ),
				)
			)
		);
	}

	/**
	 * Clear Divi's generated CSS for one page or the whole site.
	 *
	 * @param array<string, mixed> $a Input.
	 * @return array<string, mixed>
	 */
	public static function cache_flush( array $a ): array {
		return Rest::flush( self::req( array( 'post_id' => empty( $a['id'] ) ? null : (int) $a['id'] ) ) );
	}

	// ---------- theme builder ----------

	/**
	 * List or save Theme Builder templates.
	 *
	 * @param array<string, mixed> $a Input.
	 * @return array<string, mixed>|WP_Error
	 */
	public static function theme_builder( array $a ) {
		if ( 'list' === $a['action'] ) {
			return Rest::tb_list();
		}
		$body = array();
		foreach ( array( 'template_id', 'default', 'title', 'use_on', 'exclude_from' ) as $k ) {
			if ( isset( $a[ $k ] ) ) {
				$body[ $k ] = $a[ $k ];
			}
		}
		foreach ( array( 'header', 'body', 'footer' ) as $k ) {
			if ( ! isset( $a[ $k ] ) || ! is_array( $a[ $k ] ) ) {
				continue;
			}
			$spec = $a[ $k ];
			if ( isset( $spec['markup'] ) ) {
				$spec['markup'] = Blocks::ensure_placeholder( (string) $spec['markup'] );
				$check          = Validator::guard( null, Blocks::parse( $spec['markup'] ) );
				if ( is_wp_error( $check ) ) {
					return $check;
				}
			}
			$body[ $k ] = $spec;
		}
		return ThemeBuilder::save_template( $body );
	}

	// ---------- SEO ----------

	/**
	 * Length and sanity hints; advisory only.
	 *
	 * @param array<string, mixed> $f       Fields being set.
	 * @param array<string, mixed> $current Current fields.
	 * @return string[]
	 */
	public static function seo_hints( array $f, array $current ): array {
		$hints = array();
		$title = $f['title'] ?? ( $current['title'] ?? null );
		$desc  = $f['description'] ?? ( $current['description'] ?? null );
		if ( isset( $f['title'] ) && Json::js_length( (string) $f['title'] ) > 60 ) {
			$hints[] = 'title is ' . Json::js_length( (string) $f['title'] ) . ' chars; Google usually cuts off around 60';
		}
		if ( isset( $f['description'] ) && '' !== $f['description'] ) {
			$len = Json::js_length( (string) $f['description'] );
			if ( $len < 70 || $len > 160 ) {
				$hints[] = "description is $len chars; aim for 70–160";
			}
		}
		if ( true === ( $f['noindex'] ?? null ) ) {
			$hints[] = 'noindex hides this page from search engines';
		}
		if ( ! empty( $f['canonical'] ) && ! preg_match( '/^https?:\/\//', (string) $f['canonical'] ) ) {
			$hints[] = 'canonical should be a full https:// URL';
		}
		if ( null !== $title && null !== $desc && '' !== $title && false !== $title && $title === $desc ) {
			$hints[] = 'title and description are identical';
		}
		return $hints;
	}

	/**
	 * Fingerprint of what a plan saw (same hash as apps/mcp/src/tools/seo.ts).
	 *
	 * @param array<int, array<string, mixed>> $rows Rows with id, current and fields.
	 */
	public static function plan_hash( array $rows ): string {
		$canon = array();
		foreach ( $rows as $r ) {
			$keys = array_map( 'strval', array_keys( $r['fields'] ) );
			sort( $keys, SORT_STRING );
			$current = new \stdClass();
			$fields  = new \stdClass();
			foreach ( $keys as $k ) {
				$current->{$k} = $r['current'][ $k ] ?? '';
				$fields->{$k}  = $r['fields'][ $k ];
			}
			$canon[] = array(
				'id'      => (int) $r['id'],
				'current' => $current,
				'fields'  => $fields,
			);
		}
		usort( $canon, static fn( $x, $y ) => $x['id'] <=> $y['id'] );
		$canon = array_map(
			static fn( $c ) => (object) array(
				'id'      => $c['id'],
				'current' => $c['current'],
				'fields'  => $c['fields'],
			),
			$canon
		);
		return hash( 'sha256', Json::encode( $canon ) );
	}

	/**
	 * Current values, diff and hints for a set of SEO changes.
	 *
	 * @param array<int, array<string, mixed>> $items Items with id and fields.
	 * @return array<string, mixed>|WP_Error
	 */
	private static function seo_plan( array $items ) {
		$rows = array();
		foreach ( $items as $item ) {
			$state = Rest::seo_get( self::req( array( 'id' => (int) $item['id'] ) ) );
			if ( empty( $state['provider'] ) ) {
				return new WP_Error( 'mdw_dmcp_no_seo', 'No supported SEO plugin is active (Rank Math, Yoast SEO, The SEO Framework or SEOPress).', array( 'status' => 501 ) );
			}
			$current = (array) ( $state['fields'] ?? array() );
			$fields  = (array) $item['fields'];
			$changes = array();
			foreach ( $fields as $k => $v ) {
				$from = $current[ $k ] ?? ( 'noindex' === $k ? false : '' );
				if ( $from !== $v ) {
					$changes[] = array(
						'field' => $k,
						'from'  => $from,
						'to'    => $v,
					);
				}
			}
			$rows[] = array(
				'id'       => (int) $item['id'],
				'provider' => $state['label'] ?? null,
				'current'  => (object) $current,
				'fields'   => (object) $fields,
				'changes'  => $changes,
				'hints'    => self::seo_hints( $fields, $current ),
			);
		}
		$hash_rows = array_map(
			static fn( $r ) => array(
				'id'      => $r['id'],
				'current' => (array) $r['current'],
				'fields'  => (array) $r['fields'],
			),
			$rows
		);
		return array(
			'rows'      => $rows,
			'plan_hash' => self::plan_hash( $hash_rows ),
		);
	}

	/**
	 * SEO get / set / plan / apply.
	 *
	 * @param array<string, mixed> $a Input.
	 * @return array<string, mixed>|WP_Error
	 */
	public static function seo( array $a ) {
		$reason = isset( $a['reason'] ) ? (string) $a['reason'] : null;
		switch ( $a['action'] ) {
			case 'get':
				$ids = $a['ids'] ?? ( isset( $a['id'] ) ? array( $a['id'] ) : array() );
				if ( ! $ids ) {
					return new WP_Error( 'mdw_dmcp_bad_request', 'get needs id or ids', array( 'status' => 400 ) );
				}
				return array( 'pages' => array_map( static fn( $id ) => Rest::seo_get( self::req( array( 'id' => (int) $id ) ) ), $ids ) );
			case 'set':
				if ( ! isset( $a['id'] ) || empty( $a['fields'] ) ) {
					return new WP_Error( 'mdw_dmcp_bad_request', 'set needs id and fields', array( 'status' => 400 ) );
				}
				$before = Rest::seo_get( self::req( array( 'id' => (int) $a['id'] ) ) );
				$res    = Rest::seo_set(
					self::req(
						array(
							'id'     => (int) $a['id'],
							'fields' => $a['fields'],
							'reason' => $reason ?? 'seo set',
						)
					)
				);
				if ( is_wp_error( $res ) ) {
					return $res;
				}
				return $res + array(
					'previous' => (object) $before['fields'],
					'hints'    => self::seo_hints( (array) $a['fields'], (array) $before['fields'] ),
				);
			case 'plan':
				if ( empty( $a['items'] ) ) {
					return new WP_Error( 'mdw_dmcp_bad_request', 'plan needs items', array( 'status' => 400 ) );
				}
				$plan = self::seo_plan( $a['items'] );
				if ( is_wp_error( $plan ) ) {
					return $plan;
				}
				$changed = count( array_filter( $plan['rows'], static fn( $r ) => (bool) $r['changes'] ) );
				return $plan + array( 'summary' => "$changed of " . count( $plan['rows'] ) . ' page(s) would change. Run apply with the same items and this plan_hash.' );
			case 'apply':
				if ( empty( $a['items'] ) || empty( $a['plan_hash'] ) ) {
					return new WP_Error( 'mdw_dmcp_bad_request', 'apply needs the items and plan_hash from plan', array( 'status' => 400 ) );
				}
				$fresh = self::seo_plan( $a['items'] );
				if ( is_wp_error( $fresh ) ) {
					return $fresh;
				}
				if ( ! hash_equals( $fresh['plan_hash'], (string) $a['plan_hash'] ) ) {
					return new WP_Error( 'mdw_dmcp_plan_stale', 'Refused: SEO values changed since the plan (or the items differ). Run plan again and review the new diff.', array( 'status' => 409 ) );
				}
				$results = array();
				foreach ( $fresh['rows'] as $row ) {
					if ( ! $row['changes'] ) {
						$results[] = array(
							'id'      => $row['id'],
							'skipped' => 'no change',
						);
						continue;
					}
					$fields = array();
					foreach ( $row['changes'] as $ch ) {
						$fields[ $ch['field'] ] = $ch['to'];
					}
					$res = Rest::seo_set(
						self::req(
							array(
								'id'     => $row['id'],
								'fields' => $fields,
								'reason' => $reason ?? 'seo bulk apply',
							)
						)
					);
					if ( is_wp_error( $res ) ) {
						$results[] = array(
							'id'    => $row['id'],
							'error' => $res->get_error_message(),
						);
						return array(
							'stopped' => true,
							'results' => $results,
							'undo'    => 'Restore each applied snapshot_id with divi-mcp-snapshots to roll back.',
						);
					}
					$results[] = array(
						'id'          => $row['id'],
						'applied'     => array_column( $row['changes'], 'field' ),
						'snapshot_id' => $res['snapshot_id'] ?? null,
					);
				}
				return array(
					'applied' => count( array_filter( $results, static fn( $r ) => isset( $r['applied'] ) ) ),
					'results' => $results,
					'undo'    => 'divi-mcp-snapshots restore <snapshot_id> per page',
				);
		}
		return new WP_Error( 'mdw_dmcp_bad_request', 'Unknown action', array( 'status' => 400 ) );
	}

	// ---------- library ----------

	/**
	 * What kind of library item a block becomes.
	 *
	 * @param Block $b Block.
	 */
	public static function layout_type_of( Block $b ): string {
		if ( 'divi/placeholder' === $b->name ) {
			return 'layout';
		}
		if ( 'divi/section' === $b->name ) {
			return 'section';
		}
		if ( 'divi/row' === $b->name || 'divi/row-inner' === $b->name ) {
			return 'row';
		}
		return 'module';
	}

	/**
	 * Divi's fullwidth flag: fullwidth sections and fullwidth-* modules.
	 *
	 * @param Block $b Block.
	 */
	public static function width_of( Block $b ): string {
		$type = Tree::get( $b->attrs, array( 'module', 'advanced', 'type', 'desktop', 'value' ) );
		return 'fullwidth' === $type || 0 === strpos( (string) $b->name, 'divi/fullwidth-' ) ? 'fullwidth' : 'regular';
	}

	/**
	 * The reference block Divi uses for a global library item.
	 *
	 * @param int $id Library item id.
	 */
	public static function reference_markup( int $id ): string {
		return '<!-- wp:divi/global-layout {"globalModule":"' . $id . '"} /-->';
	}

	/**
	 * Library content without its placeholder wrapper, ready to insert into a page.
	 *
	 * @param string $content Library item content.
	 */
	public static function library_blocks( string $content ): string {
		$top = Tree::top_level( Blocks::parse( $content ) );
		if ( 1 === count( $top ) && 'divi/placeholder' === $top[0]->name ) {
			return implode( '', array_map( array( Blocks::class, 'serialize_block' ), $top[0]->inner ) );
		}
		return Blocks::serialize( $top );
	}

	/**
	 * Save a library item through the REST library route.
	 *
	 * @param array<string, mixed> $body Fields for Rest::library_save.
	 * @return array<string, mixed>|WP_Error
	 */
	private static function library_save( array $body ) {
		return Rest::library_save( self::req( $body ) );
	}

	/**
	 * Divi Library: list / save / insert.
	 *
	 * @param array<string, mixed> $a Input.
	 * @return array<string, mixed>|WP_Error
	 */
	public static function library( array $a ) {
		$action = (string) $a['action'];
		if ( 'list' === $action ) {
			$items = Rest::library_list(
				self::req(
					array(
						'type'   => self::arg( $a, 'type' ),
						'scope'  => self::arg( $a, 'scope' ),
						'search' => self::arg( $a, 'search' ),
					)
				)
			);
			return is_wp_error( $items ) ? $items : array( 'items' => $items );
		}

		if ( 'save' === $action ) {
			if ( empty( $a['name'] ) ) {
				return new WP_Error( 'mdw_dmcp_bad_request', 'save needs name', array( 'status' => 400 ) );
			}
			$scope = ! empty( $a['global'] ) ? 'global' : 'non_global';
			if ( isset( $a['markup'] ) ) {
				if ( isset( $a['id'] ) || isset( $a['path'] ) ) {
					return new WP_Error( 'mdw_dmcp_bad_request', 'Pass markup or id + path, not both', array( 'status' => 400 ) );
				}
				$content = Blocks::ensure_placeholder( (string) $a['markup'] );
				$top     = Tree::top_level( Blocks::parse( $content ) );
				$first   = isset( $top[0] ) ? ( $top[0]->inner[0] ?? null ) : null;
				if ( ! $first ) {
					return new WP_Error( 'mdw_dmcp_bad_request', 'markup holds no blocks', array( 'status' => 400 ) );
				}
				$validation = Validator::guard( null, Blocks::parse( $content ) );
				if ( is_wp_error( $validation ) ) {
					return $validation;
				}
				$type = $a['type'] ?? ( count( $top[0]->inner ) > 1 ? 'layout' : self::layout_type_of( $first ) );
				$res  = self::library_save(
					array(
						'name'        => $a['name'],
						'content'     => $content,
						'layout_type' => $type,
						'scope'       => $scope,
						'width'       => self::width_of( $first ),
						'module'      => 'module' === $type ? (string) $first->name : null,
						'categories'  => self::arg( $a, 'categories' ),
					)
				);
				return is_wp_error( $res ) ? $res : $res + array( 'validation' => $validation );
			}
			if ( ! isset( $a['id'], $a['path'] ) || empty( $a['checksum'] ) ) {
				return new WP_Error( 'mdw_dmcp_bad_request', 'save from a page needs id, path and checksum (or pass markup)', array( 'status' => 400 ) );
			}
			$id   = (int) $a['id'];
			$page = self::post( $id );
			if ( $page['checksum'] !== $a['checksum'] ) {
				return self::stale( $id, $page['checksum'], 'saving' );
			}
			$doc  = Blocks::parse( $page['content'] );
			$node = Tree::resolve( $doc, (string) $a['path'] );
			if ( 'divi/global-layout' === $node->name ) {
				$ref = Json::prop( $node->attrs, 'globalModule' );
				return new WP_Error( 'mdw_dmcp_bad_request', 'That block is already a reference to library item ' . ( null === $ref ? 'undefined' : ( is_string( $ref ) ? $ref : Json::encode( $ref ) ) ), array( 'status' => 400 ) );
			}
			$type  = self::layout_type_of( $node );
			$block = Blocks::serialize_block( $node );
			$saved = self::library_save(
				array(
					'name'        => $a['name'],
					'content'     => 'layout' === $type ? $block : Blocks::ensure_placeholder( $block ),
					'layout_type' => $type,
					'scope'       => $scope,
					'width'       => self::width_of( $node ),
					'module'      => 'module' === $type ? (string) $node->name : null,
					'categories'  => self::arg( $a, 'categories' ),
				)
			);
			if ( is_wp_error( $saved ) ) {
				return $saved;
			}
			if ( empty( $a['global'] ) || 'layout' === $type ) {
				return $saved + array( 'page_unchanged' => true );
			}
			// Link the page to the new global item, the way Divi's own "save as global" does.
			$ops = array(
				array(
					'op'     => 'replace',
					'path'   => (string) $a['path'],
					'markup' => self::reference_markup( (int) $saved['id'] ),
				),
			);
			Tree::apply_ops( $doc, $ops );
			$next  = Blocks::serialize( $doc );
			$check = Validator::guard( Blocks::parse( $page['content'] ), Blocks::parse( $next ) );
			if ( is_wp_error( $check ) ) {
				return $check;
			}
			$write = self::write( $id, $next, (string) $a['checksum'], "linked {$a['path']} to global library item #{$saved['id']}" );
			return is_wp_error( $write ) ? $write : $saved + array( 'page' => $write );
		}

		// Insert.
		if ( ! isset( $a['id'], $a['item'], $a['parent'] ) || empty( $a['checksum'] ) ) {
			return new WP_Error( 'mdw_dmcp_bad_request', 'insert needs id, item, parent and checksum', array( 'status' => 400 ) );
		}
		$items = Rest::library_list( self::req( array() ) );
		if ( is_wp_error( $items ) ) {
			return $items;
		}
		$meta = null;
		foreach ( $items as $i ) {
			if ( (int) $i['id'] === (int) $a['item'] ) {
				$meta = $i;
			}
		}
		if ( ! $meta ) {
			return new WP_Error( 'mdw_dmcp_not_found', "Library item #{$a['item']} not found", array( 'status' => 404 ) );
		}
		if ( ! $meta['global'] && ! Rest::can_edit( (int) $meta['id'] ) ) {
			return new WP_Error( 'mdw_dmcp_forbidden', 'Sorry, you are not allowed to read that library item.', array( 'status' => 403 ) );
		}
		$markup = $meta['global'] ? self::reference_markup( (int) $meta['id'] ) : self::library_blocks( self::post( (int) $meta['id'] )['content'] );
		if ( '' === $markup ) {
			return new WP_Error( 'mdw_dmcp_bad_request', "Library item #{$a['item']} is empty", array( 'status' => 400 ) );
		}
		$id   = (int) $a['id'];
		$page = self::post( $id );
		if ( $page['checksum'] !== $a['checksum'] ) {
			return self::stale( $id, $page['checksum'], 'inserting' );
		}
		$doc        = Blocks::parse( $page['content'] );
		$log        = Tree::apply_ops(
			$doc,
			array(
				array(
					'op'     => 'insert',
					'parent' => (string) $a['parent'],
					'index'  => self::arg( $a, 'index' ),
					'markup' => $markup,
				),
			)
		);
		$next       = Blocks::serialize( $doc );
		$validation = Validator::guard( Blocks::parse( $page['content'] ), Blocks::parse( $next ) );
		if ( is_wp_error( $validation ) ) {
			return $validation;
		}
		$res = self::write( $id, $next, (string) $a['checksum'], "inserted library item #{$meta['id']} ({$meta['title']})" );
		if ( is_wp_error( $res ) ) {
			return $res;
		}
		return array(
			'log'    => $log,
			'linked' => (bool) $meta['global'],
		) + $res + array( 'validation' => $validation );
	}

	/**
	 * Secure Custom Fields: list / export / import / values / set.
	 *
	 * @param array<string, mixed> $a Input.
	 * @return array<string, mixed>|WP_Error
	 */
	public static function fields( array $a ) {
		$action = (string) ( $a['action'] ?? '' );
		$reason = isset( $a['reason'] ) ? (string) $a['reason'] : null;
		switch ( $action ) {
			case 'list':
				return Rest::fields_list();
			case 'export':
				return Rest::fields_export( self::req( array( 'keys' => (array) ( $a['keys'] ?? array() ) ) ) );
			case 'import':
				if ( empty( $a['items'] ) || ! is_array( $a['items'] ) ) {
					return new WP_Error( 'mdw_dmcp_bad_request', 'import needs items (the shape export returns)', array( 'status' => 400 ) );
				}
				return Rest::fields_import(
					self::req(
						array(
							'items'   => $a['items'],
							'dry_run' => false !== ( $a['dry_run'] ?? true ),
							'reason'  => $reason ?? 'import',
						)
					)
				);
			case 'values':
				if ( ! isset( $a['id'] ) ) {
					return new WP_Error( 'mdw_dmcp_bad_request', 'values needs id', array( 'status' => 400 ) );
				}
				return Rest::fields_values( self::req( array( 'id' => (int) $a['id'] ) ) );
			case 'set':
				if ( ! isset( $a['id'], $a['values'] ) || empty( $a['checksum'] ) ) {
					return new WP_Error( 'mdw_dmcp_bad_request', 'set needs id, values and checksum (from action=values)', array( 'status' => 400 ) );
				}
				return Rest::fields_set(
					self::req(
						array(
							'id'                => (int) $a['id'],
							'values'            => $a['values'],
							'expected_checksum' => (string) $a['checksum'],
							'reason'            => $reason ?? 'set fields',
						)
					)
				);
		}
		return new WP_Error( 'mdw_dmcp_bad_request', 'action must be list, export, import, values or set', array( 'status' => 400 ) );
	}
}
