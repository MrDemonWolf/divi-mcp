<?php
/**
 * Structure checks against Divi's own module catalog (Schema::catalog()).
 *
 * PHP port of apps/mcp/src/validate.ts. Errors are structural facts from
 * Divi's metadata; warnings are hints. Writes are refused only when an edit
 * ADDS errors, so pages that already carry legacy quirks stay editable.
 *
 * @package   MrDemonWolf\DiviMcp
 * @author    MrDemonWolf, Inc.
 * @copyright 2026 MrDemonWolf, Inc.
 * @license   GPL-3.0-or-later
 */

namespace MrDemonWolf\DiviMcp;

defined( 'ABSPATH' ) || exit;

/**
 * Divi structure validator.
 */
final class Validator {

	/** Not module definitions, but valid page structure. */
	private const WRAPPERS = array( 'divi/placeholder', 'divi/global-layout', 'divi/global-slot', 'divi/canvas-portal' );

	/** Attribute keys any block may carry besides its metadata groups. */
	private const COMMON_ATTRS = array( 'builderVersion', 'modulePreset', 'groupPreset', 'localAttrsMap', 'themeBuilderArea', 'globalModule', 'globalParent' );

	/**
	 * Catalog for this request.
	 *
	 * @var array<string, mixed>|null
	 */
	private static $catalog = null;

	/**
	 * Divi's catalog, built once per request.
	 *
	 * @return array<string, mixed>
	 */
	public static function catalog(): array {
		if ( null === self::$catalog ) {
			self::$catalog = Schema::catalog();
		}
		return self::$catalog;
	}

	/**
	 * A catalog settings map (stdClass or array) as a PHP array.
	 *
	 * @param mixed $value Value.
	 * @return array<string, mixed>|null
	 */
	private static function map( $value ): ?array {
		if ( $value instanceof \stdClass ) {
			return get_object_vars( $value );
		}
		return is_array( $value ) ? $value : null;
	}

	/**
	 * Validate a document.
	 *
	 * @param Block[]              $doc     Document.
	 * @param array<string, mixed> $catalog Catalog from Schema::catalog().
	 * @return array<int, array{level: string, code: string, path: string, module: string, message: string}>
	 */
	public static function validate( array $doc, array $catalog ): array {
		$issues     = array();
		$modules    = (array) ( $catalog['modules'] ?? array() );
		$registered = array_map( 'strval', (array) ( $catalog['registered'] ?? array() ) );
		$divi       = null === ( $catalog['divi'] ?? null ) ? '?' : (string) $catalog['divi'];
		$parent_of  = array();
		foreach ( $modules as $name => $info ) {
			foreach ( (array) ( $info['children'] ?? array() ) as $child ) {
				$parent_of[ $child ][] = (string) $name;
			}
		}
		// Divi names the social follow child differently in childrenName and on disk.
		if ( isset( $modules['divi/social-media-follow-item'] ) ) {
			$parent_of['divi/social-media-follow-item'][] = 'divi/social-media-follow';
		}

		$where = static fn( ?string $n ) => null !== $n && 'divi/placeholder' !== $n ? Tree::short_name( $n ) : 'the top of the page';
		$add   = static function ( string $level, string $code, string $path, Block $b, string $message ) use ( &$issues ) {
			$label    = Tree::admin_label( $b );
			$issues[] = array(
				'level'   => $level,
				'code'    => $code,
				'path'    => $path,
				'module'  => Tree::short_name( $b->name ) . ( null !== $label ? " [$label]" : '' ),
				'message' => $message,
			);
		};
		$names = static fn( array $items, string $sep ) => implode( $sep, array_map( array( Tree::class, 'short_name' ), $items ) );

		$check = static function ( Block $b, ?Block $container, string $path ) use ( $modules, $registered, $divi, $parent_of, $where, $add, $names ) {
			$name   = (string) $b->name;
			$p_name = $container ? $container->name : null;
			$info   = $modules[ $name ] ?? null;
			$p_info = null !== $p_name ? ( $modules[ $p_name ] ?? null ) : null;
			$wrap   = in_array( $name, self::WRAPPERS, true );

			if ( ! $info && ! $wrap ) {
				$is_divi = 0 === strpos( $name, 'divi/' );
				if ( $is_divi && ! in_array( $name, $registered, true ) ) {
					$add( 'error', 'unknown_module', $path, $b, "\"$name\" is not a Divi module on this site (Divi $divi). Check the name." );
				} elseif ( ! $is_divi && ! in_array( $name, $registered, true ) ) {
					$add( 'warning', 'unregistered_block', $path, $b, "\"$name\" is not registered on this site; it may not render." );
				}
				return; // Unknown or third-party: no nesting rules to apply.
			}
			if ( $wrap ) {
				return;
			}

			$cat          = (string) ( $info['category'] ?? '' );
			$children     = array_map( 'strval', (array) ( $info['children'] ?? array() ) );
			$in_container = null === $p_name || in_array( $p_name, array( 'divi/placeholder', 'divi/global-layout', 'divi/global-slot' ), true );
			$short        = Tree::short_name( $name );

			// Where this block may sit.
			if ( 'divi/section' === $name ) {
				if ( ! $in_container ) {
					$add( 'error', 'section_not_top_level', $path, $b, 'A section must be at the top of the page, not inside ' . $where( $p_name ) . '.' );
				}
			} elseif ( 'divi/column' === $name || 'divi/column-inner' === $name ) {
				$ok = 'divi/column' === $name ? array( 'divi/row', 'divi/section' ) : array( 'divi/row-inner' );
				if ( null === $p_name || ! in_array( $p_name, $ok, true ) ) {
					$add( 'error', 'column_outside_row', $path, $b, "$short must be inside " . $names( $ok, ' or ' ) . ', not ' . $where( $p_name ) . '.' );
				}
			} elseif ( 'child-module' === $cat ) {
				$parents = $parent_of[ $name ] ?? array();
				if ( null === $p_name || ! in_array( $p_name, $parents, true ) ) {
					$list = $names( $parents, ' or ' );
					$add( 'error', 'child_outside_parent', $path, $b, "$short only works inside " . ( '' !== $list ? $list : 'its parent module' ) . ', not ' . $where( $p_name ) . '.' );
				}
			} elseif ( 'fullwidth-module' === $cat ) {
				if ( 'divi/section' !== $p_name ) {
					$add( 'error', 'fullwidth_outside_section', $path, $b, "$short must sit directly in a (fullwidth) section, not " . $where( $p_name ) . '.' );
				}
			} elseif ( 'module' === $cat || in_array( $name, array( 'divi/group', 'divi/row', 'divi/row-inner' ), true ) ) {
				if ( $in_container ) {
					$add( 'error', 'needs_section', $path, $b, "$short cannot sit at the top of the page; wrap it in section → row → column." );
				} elseif ( 'divi/section' === $p_name && 'module' === $cat ) {
					$add( 'error', 'module_in_section', $path, $b, "$short cannot sit directly in a section; put it in a row → column." );
				}
			}

			// What this block may contain.
			if ( $p_info && 'divi/row' === $p_name && 'divi/column' !== $name ) {
				$add( 'error', 'row_child_not_column', $path, $b, "A row can only hold columns, not $short." );
			} elseif ( $p_info && 'divi/row-inner' === $p_name && 'divi/column-inner' !== $name ) {
				$add( 'error', 'row_child_not_column', $path, $b, "An inner row can only hold inner columns, not $short." );
			}
			if ( $b->inner && 'module' === $cat && ! $children ) {
				$add( 'error', 'leaf_has_children', $path, $b, "$short cannot contain other modules (it has " . count( $b->inner ) . ').' );
			}
			if ( 'module' === $cat && $children ) {
				foreach ( $b->inner as $c ) {
					if ( null !== $c->name && ! in_array( $c->name, $children, true ) && isset( $modules[ $c->name ] ) && 'child-module' !== ( $modules[ $c->name ]['category'] ?? '' ) ) {
						$add( 'error', 'wrong_child', $path, $b, "$short can only hold " . $names( $children, ', ' ) . ', not ' . Tree::short_name( $c->name ) . '.' );
					}
				}
			}

			// Hints.
			if ( ! Json::has( $b->attrs, 'builderVersion' ) ) {
				$add( 'warning', 'missing_builder_version', $path, $b, 'No builderVersion attr; Divi may migrate this block on next open.' );
			}
			$known    = array_merge( array_map( 'strval', (array) ( $info['attrs'] ?? array() ) ), self::COMMON_ATTRS );
			$settings = self::map( $info['settings'] ?? null );
			foreach ( Json::keys( $b->attrs ) as $key ) {
				if ( ! in_array( $key, $known, true ) ) {
					$add( 'warning', 'unknown_attr_group', $path, $b, "Attribute group \"$key\" is not defined for $short; Divi will ignore it." );
					continue;
				}
				$group = null === $settings ? null : self::map( $settings[ $key ] ?? null );
				$value = Json::prop( $b->attrs, $key );
				if ( null === $group || ! $value instanceof \stdClass ) {
					continue;
				}
				foreach ( Json::keys( $value ) as $setting ) {
					if ( ! array_key_exists( $setting, $group ) ) {
						$add( 'warning', 'unknown_setting', $path, $b, "\"$key.$setting\" is not a $short setting (expected " . implode( ', ', array_map( 'strval', array_keys( $group ) ) ) . '); Divi will ignore it.' );
						continue;
					}
					$styles = $group[ $setting ];
					$inner  = Json::prop( $value, $setting );
					if ( ! is_array( $styles ) || ! $inner instanceof \stdClass ) {
						continue;
					}
					foreach ( Json::keys( $inner ) as $style ) {
						if ( ! in_array( $style, array_map( 'strval', $styles ), true ) ) {
							$add( 'warning', 'unknown_style', $path, $b, "\"$key.$setting.$style\" is not a $short style option; Divi will ignore it." );
						}
					}
				}
			}
			if ( preg_match_all( '/var\(' . Json::WS . '*--([a-zA-Z0-9_-]+)/u', Json::encode( $b->attrs ), $vars ) ) {
				foreach ( $vars[1] as $var ) {
					if ( ! preg_match( '/^(gcid|gvid)-/', $var ) ) {
						$add( 'warning', 'foreign_css_variable', $path, $b, "var(--$var) is not a Divi global color/variable; it renders empty if the site does not define it." );
					}
				}
			}
		};

		$walk = static function ( array $nodes, ?Block $container, string $prefix ) use ( &$walk, $check ) {
			foreach ( $nodes as $i => $b ) {
				$path = '' !== $prefix ? "$prefix.$i" : (string) $i;
				$check( $b, $container, $path );
				$walk( $b->inner, $b, $path );
			}
		};
		$walk( Tree::top_level( $doc ), null, '' );
		return $issues;
	}

	/**
	 * Errors in $after that $before did not already have. An error at the same
	 * path with the same code, module and message is the old one. Edits shift
	 * paths, so what is left over is then matched by code, module and message
	 * alone, each old error absorbing at most one new one.
	 *
	 * @param array<int, array<string, string>> $before Issues before.
	 * @param array<int, array<string, string>> $after  Issues after.
	 * @return array<int, array<string, string>>
	 */
	public static function new_errors( array $before, array $after ): array {
		$loose = static fn( array $i ) => $i['code'] . '|' . $i['module'] . '|' . $i['message'];
		$exact = static fn( array $i ) => $loose( $i ) . '|' . $i['path'];
		$errs  = static fn( array $xs ) => array_values( array_filter( $xs, static fn( $i ) => 'error' === $i['level'] ) );
		$take  = static function ( array &$seen, string $key ): bool {
			$n = $seen[ $key ] ?? 0;
			if ( $n > 0 ) {
				$seen[ $key ] = $n - 1;
			}
			return $n > 0;
		};

		$exact_seen = array();
		foreach ( $errs( $before ) as $i ) {
			$exact_seen[ $exact( $i ) ] = ( $exact_seen[ $exact( $i ) ] ?? 0 ) + 1;
		}
		$unmatched = array();
		foreach ( $errs( $after ) as $i ) {
			if ( ! $take( $exact_seen, $exact( $i ) ) ) {
				$unmatched[] = $i;
			}
		}
		$loose_seen = array();
		foreach ( $errs( $before ) as $i ) {
			if ( ( $exact_seen[ $exact( $i ) ] ?? 0 ) > 0 ) {
				--$exact_seen[ $exact( $i ) ];
				$loose_seen[ $loose( $i ) ] = ( $loose_seen[ $loose( $i ) ] ?? 0 ) + 1;
			}
		}
		$added = array();
		foreach ( $unmatched as $i ) {
			if ( ! $take( $loose_seen, $loose( $i ) ) ) {
				$added[] = $i;
			}
		}
		return $added;
	}

	/**
	 * One line per issue, capped.
	 *
	 * @param array<int, array<string, string>> $issues Issues.
	 * @param int                               $max    Maximum lines.
	 */
	public static function format_issues( array $issues, int $max = 25 ): string {
		$lines = array();
		foreach ( array_slice( $issues, 0, $max ) as $i ) {
			$lines[] = ( 'error' === $i['level'] ? '✖' : '⚠' ) . " {$i['path']} {$i['module']}: {$i['message']} ({$i['code']})";
		}
		if ( count( $issues ) > $max ) {
			$lines[] = '… and ' . ( count( $issues ) - $max ) . ' more';
		}
		return implode( "\n", $lines );
	}

	/**
	 * Validate $after against the catalog; refuse when it adds errors $before did not have.
	 *
	 * @param Block[]|null $before Document before the change, or null for new content.
	 * @param Block[]      $after  Document after the change.
	 * @return array<string, mixed>|\WP_Error Summary for the reply, or the refusal.
	 */
	public static function guard( ?array $before, array $after ) {
		$catalog = self::catalog();
		if ( empty( $catalog['modules'] ) ) {
			return array(
				'checked'    => false,
				'new_errors' => 0,
				'warnings'   => 0,
			);
		}
		$prev  = null === $before ? array() : self::validate( $before, $catalog );
		$next  = self::validate( $after, $catalog );
		$added = self::new_errors( $prev, $next );
		if ( $added ) {
			return new \WP_Error(
				'mdw_dmcp_invalid_structure',
				"Refused: this change would break the Divi structure (nothing was saved).\n" . self::format_issues( $added ) . "\n"
				. 'Fix the markup (section → row → column → module; child modules inside their parent) and retry.',
				array( 'status' => 422 )
			);
		}
		$prev_warn = array();
		foreach ( $prev as $i ) {
			if ( 'warning' === $i['level'] ) {
				$prev_warn[ $i['code'] . '|' . $i['path'] ] = true;
			}
		}
		$warnings = array_values( array_filter( $next, static fn( $i ) => 'warning' === $i['level'] && ! isset( $prev_warn[ $i['code'] . '|' . $i['path'] ] ) ) );
		$out      = array(
			'checked'    => true,
			'new_errors' => 0,
			'warnings'   => count( $warnings ),
		);
		if ( $warnings ) {
			$out['report'] = self::format_issues( $warnings, 10 );
		}
		return $out;
	}
}
