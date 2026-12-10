<?php
/**
 * Path-addressed view of a parsed Divi page, plus the edit operations.
 *
 * PHP port of apps/mcp/src/tree.ts. A path is dot-separated child indexes
 * over named blocks only, e.g. `0.2.1`. Freeform whitespace between blocks
 * never gets an index.
 *
 * @package   MrDemonWolf\DiviMcp
 * @author    MrDemonWolf, Inc.
 * @copyright 2026 MrDemonWolf, Inc.
 * @license   GPL-3.0-or-later
 */

namespace MrDemonWolf\DiviMcp;

defined( 'ABSPATH' ) || exit;

/**
 * Tree reading and editing helpers.
 */
final class Tree {

	const GLOBAL_LAYOUT = 'divi/global-layout';

	const GLOBAL_MSG = 'That block is a link to a global Divi Library item. Edit the item itself with divi-mcp-library (it updates every page that uses it), or remove/replace the link to detach this page from it.';

	/**
	 * Throw a tree error.
	 *
	 * @param string $message Plain-text message.
	 * @return never
	 * @throws \RuntimeException Always.
	 */
	private static function fail( string $message ) {
		// phpcs:ignore WordPress.Security.EscapeOutput.ExceptionNotEscaped -- plain-text message for the MCP client, never HTML output.
		throw new \RuntimeException( $message );
	}

	/**
	 * Named blocks of a list.
	 *
	 * @param Block[] $doc Blocks.
	 * @return Block[]
	 */
	public static function top_level( array $doc ): array {
		return array_values( array_filter( $doc, static fn( Block $b ) => null !== $b->name ) );
	}

	/**
	 * Parse "0.2.1" into indexes.
	 *
	 * @param string $path Path.
	 * @return int[]
	 */
	private static function parse_path( string $path ): array {
		if ( ! preg_match( '/^\d+(\.\d+)*$/D', $path ) ) {
			self::fail( "Bad path \"$path\" (expected e.g. 0.2.1)" );
		}
		return array_map( 'intval', explode( '.', $path ) );
	}

	/**
	 * Resolve a path to its block.
	 *
	 * @param Block[] $doc  Document.
	 * @param string  $path Path.
	 */
	public static function resolve( array $doc, string $path ): Block {
		$idx  = self::parse_path( $path );
		$list = self::top_level( $doc );
		$node = null;
		foreach ( $idx as $depth => $i ) {
			$node = $list[ $i ] ?? null;
			if ( ! $node ) {
				self::fail( 'No block at path ' . implode( '.', array_slice( $idx, 0, $depth + 1 ) ) );
			}
			$list = $node->inner;
		}
		if ( ! $node ) {
			self::fail( "No block at path $path" );
		}
		return $node;
	}

	/**
	 * Short display name: `divi/text` → `text`, freeform → `#html`.
	 *
	 * @param string|null $name Block name.
	 */
	public static function short_name( ?string $name ): string {
		if ( null === $name ) {
			return '#html';
		}
		return 0 === strpos( $name, 'divi/' ) ? substr( $name, 5 ) : $name;
	}

	/**
	 * Follow keys through nested objects (JavaScript optional chaining).
	 *
	 * @param mixed    $obj  Start value.
	 * @param string[] $keys Keys.
	 * @return mixed
	 */
	public static function get( $obj, array $keys ) {
		foreach ( $keys as $key ) {
			if ( $obj instanceof \stdClass ) {
				$obj = Json::prop( $obj, $key );
			} elseif ( is_array( $obj ) && ctype_digit( $key ) ) {
				$obj = $obj[ (int) $key ] ?? null;
			} else {
				return null;
			}
		}
		return $obj;
	}

	/**
	 * The block's admin label, if any.
	 *
	 * @param Block $b Block.
	 */
	public static function admin_label( Block $b ): ?string {
		$v = self::get( $b->attrs, array( 'module', 'meta', 'adminLabel', 'desktop', 'value' ) );
		return is_string( $v ) && '' !== $v ? $v : null;
	}

	/**
	 * Every string leaf of a value, in JavaScript order.
	 *
	 * @param mixed    $v   Value.
	 * @param string[] $out Collected strings.
	 * @return string[]
	 */
	public static function string_leaves( $v, array &$out = array() ): array {
		if ( is_string( $v ) ) {
			$out[] = $v;
		} elseif ( is_array( $v ) ) {
			foreach ( $v as $x ) {
				self::string_leaves( $x, $out );
			}
		} elseif ( $v instanceof \stdClass ) {
			foreach ( Json::keys( $v ) as $k ) {
				self::string_leaves( Json::prop( $v, $k ), $out );
			}
		}
		return $out;
	}

	/**
	 * Tags out, &nbsp; and whitespace runs collapsed, trimmed.
	 *
	 * @param string $s HTML.
	 */
	public static function strip_html( string $s ): string {
		$s = (string) preg_replace( '/<[^>]*>/', ' ', $s );
		$s = str_replace( '&nbsp;', ' ', $s );
		return Json::js_trim( Json::collapse_ws( $s ) );
	}

	/**
	 * First human-readable text in a module's content-ish attributes.
	 *
	 * @param Block $b   Block.
	 * @param int   $max Maximum length (UTF-16 units).
	 */
	public static function text_snippet( Block $b, int $max = 60 ): ?string {
		foreach ( array( 'title', 'content', 'text', 'button', 'name', 'heading' ) as $key ) {
			$leaves = array();
			foreach ( self::string_leaves( Json::prop( $b->attrs, $key ), $leaves ) as $s ) {
				$t = self::strip_html( $s );
				if ( '' !== $t && 0 !== strpos( $t, '$variable(' ) && ! preg_match( '/^(#|rgba?\(|\d+(px|em|rem|%)?$)/D', $t ) ) {
					return Json::js_length( $t ) > $max ? Json::js_head( $t, $max - 1 ) . '…' : $t;
				}
			}
		}
		return null;
	}

	/**
	 * Compact one-line-per-block outline.
	 *
	 * @param Block[]     $doc       Document.
	 * @param int|null    $max_depth Depth limit.
	 * @param string|null $root      Subtree root path.
	 */
	public static function outline( array $doc, ?int $max_depth = null, ?string $root = null ): string {
		$lines = array();
		$walk  = static function ( array $nodes, string $prefix, int $depth ) use ( &$walk, &$lines, $max_depth ) {
			foreach ( $nodes as $i => $b ) {
				$path    = '' !== $prefix ? "$prefix.$i" : (string) $i;
				$label   = self::admin_label( $b );
				$text    = self::text_snippet( $b );
				$preset  = self::get( $b->attrs, array( 'modulePreset' ) );
				$lines[] = str_repeat( '  ', $depth ) . $path . ' ' . self::short_name( $b->name )
					. ( null !== $label ? " [$label]" : '' )
					. ( null !== $text ? " \"$text\"" : '' )
					. ( Json::truthy( $preset ) ? ' preset=' . Json::encode( $preset ) : '' )
					. ( $b->inner && null !== $max_depth && $depth >= $max_depth ? ' (+' . count( $b->inner ) . ' children)' : '' );
				if ( null === $max_depth || $depth < $max_depth ) {
					$walk( $b->inner, $path, $depth + 1 );
				}
			}
		};
		if ( null !== $root && '' !== $root ) {
			$walk( self::resolve( $doc, $root )->inner, $root, 0 );
		} else {
			$walk( self::top_level( $doc ), '', 0 );
		}
		return implode( "\n", $lines );
	}

	/**
	 * Find blocks by module, admin label and/or text.
	 *
	 * @param Block[]     $doc    Document.
	 * @param string|null $module Module name (`text` or `divi/text`).
	 * @param string|null $label  Label substring.
	 * @param string|null $text   Text substring.
	 * @return array<int, array<string, string>>
	 */
	public static function find( array $doc, ?string $module, ?string $label, ?string $text ): array {
		$hits = array();
		$mod  = null !== $module && '' !== $module ? ( false !== strpos( $module, '/' ) ? $module : "divi/$module" ) : null;
		$walk = static function ( array $nodes, string $prefix ) use ( &$walk, &$hits, $mod, $label, $text ) {
			foreach ( $nodes as $i => $b ) {
				$path = '' !== $prefix ? "$prefix.$i" : (string) $i;
				$lab  = self::admin_label( $b );
				$ok   = ( null === $mod || $b->name === $mod )
					&& ( null === $label || '' === $label || false !== strpos( Json::lower( $lab ?? '' ), Json::lower( $label ) ) )
					&& ( null === $text || '' === $text || self::has_text( $b, Json::lower( $text ) ) );
				if ( $ok ) {
					$hit = array(
						'path'   => $path,
						'module' => self::short_name( $b->name ),
					);
					if ( null !== $lab ) {
						$hit['label'] = $lab;
					}
					$snippet = self::text_snippet( $b );
					if ( null !== $snippet ) {
						$hit['text'] = $snippet;
					}
					$hits[] = $hit;
				}
				$walk( $b->inner, $path );
			}
		};
		$walk( self::top_level( $doc ), '' );
		return $hits;
	}

	/**
	 * Whether any string attribute contains the (lower-cased) needle.
	 *
	 * @param Block  $b      Block.
	 * @param string $needle Lower-cased text.
	 */
	private static function has_text( Block $b, string $needle ): bool {
		foreach ( self::string_leaves( $b->attrs ) as $s ) {
			if ( false !== strpos( Json::lower( self::strip_html( $s ) ), $needle ) ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * RFC 7396 JSON Merge Patch: objects merge, null deletes, anything else replaces.
	 *
	 * @param mixed $target Current value.
	 * @param mixed $patch  Patch.
	 * @return mixed
	 */
	public static function merge_patch( $target, $patch ) {
		if ( ! $patch instanceof \stdClass ) {
			return $patch;
		}
		$out = new \stdClass();
		if ( $target instanceof \stdClass ) {
			foreach ( get_object_vars( $target ) as $k => $v ) {
				$out->{$k} = $v;
			}
		}
		foreach ( get_object_vars( $patch ) as $k => $v ) {
			if ( null === $v ) {
				unset( $out->{$k} );
			} else {
				$out->{$k} = self::merge_patch( Json::prop( $out, (string) $k ), $v );
			}
		}
		return $out;
	}

	/**
	 * Parse markup into its named blocks; at least one is required.
	 *
	 * @param string $markup Markup.
	 * @return Block[]
	 */
	private static function parse_fragment( string $markup ): array {
		$blocks = self::top_level( Blocks::parse( $markup ) );
		if ( ! $blocks ) {
			self::fail( 'Markup contains no blocks' );
		}
		return $blocks;
	}

	/**
	 * Children of a container; the root is "".
	 *
	 * @param Block[] $doc         Document.
	 * @param string  $parent_path Parent path.
	 * @return array{0: Block[], 1: Block|null}
	 */
	private static function children_of( array $doc, string $parent_path ): array {
		if ( '' === $parent_path ) {
			return array( self::top_level( $doc ), null );
		}
		$parent = self::resolve( $doc, $parent_path );
		return array( $parent->inner, $parent );
	}

	/**
	 * Split a path into its parent path and last index.
	 *
	 * @param string $path Path.
	 * @return array{0: string, 1: int}
	 */
	private static function split_path( string $path ): array {
		$idx  = self::parse_path( $path );
		$last = array_pop( $idx );
		return array( implode( '.', $idx ), $last );
	}

	/**
	 * Position of a block object in a list, or -1.
	 *
	 * @param Block[] $nodes List.
	 * @param Block   $b     Block.
	 */
	private static function index_of( array $nodes, Block $b ): int {
		$i = array_search( $b, $nodes, true );
		return false === $i ? -1 : (int) $i;
	}

	/**
	 * Insert blocks under a parent at $index (null appends).
	 *
	 * @param Block[]  $doc         Document (changed in place).
	 * @param string   $parent_path Parent path.
	 * @param int|null $index       Position.
	 * @param Block[]  $blocks      Blocks to insert.
	 */
	private static function insert_at( array &$doc, string $parent_path, ?int $index, array $blocks ): void {
		list( $list, $parent ) = self::children_of( $doc, $parent_path );
		$at                    = $index ?? count( $list );
		if ( $at < 0 || $at > count( $list ) ) {
			self::fail( "Index $at out of range 0.." . count( $list ) . ' under "' . ( '' !== $parent_path ? $parent_path : 'root' ) . '"' );
		}
		if ( ! $parent ) {
			$anchor = $list[ $at ] ?? null;
			$pos    = $anchor ? self::index_of( $doc, $anchor ) : count( $doc );
			array_splice( $doc, $pos, 0, $blocks );
			return;
		}
		if ( $parent->self_closing ) {
			$parent->self_closing = false;
			$parent->dirty        = true;
			$parent->raw_close    = null;
		}
		array_splice( $parent->inner, $at, 0, $blocks );
		$seen  = 0;
		$count = count( $parent->inner_content );
		$slot  = $count;
		for ( $i = 0; $i < $count; $i++ ) {
			if ( null === $parent->inner_content[ $i ] ) {
				if ( $seen === $at ) {
					$slot = $i;
					break;
				}
				++$seen;
			}
		}
		if ( $at === $seen && $slot === $count ) {
			// Appending: place after the last child, before any trailing text.
			$last = -1;
			foreach ( $parent->inner_content as $i => $piece ) {
				if ( null === $piece ) {
					$last = $i;
				}
			}
			$slot = -1 === $last ? $count : $last + 1;
		}
		array_splice( $parent->inner_content, $slot, 0, array_fill( 0, count( $blocks ), null ) );
	}

	/**
	 * Remove the block at a path and return it.
	 *
	 * @param Block[] $doc  Document (changed in place).
	 * @param string  $path Path.
	 */
	private static function remove_at( array &$doc, string $path ): Block {
		list( $parent_path, $index ) = self::split_path( $path );
		list( $list, $parent )       = self::children_of( $doc, $parent_path );
		$node                        = $list[ $index ] ?? null;
		if ( ! $node ) {
			self::fail( "No block at path $path" );
		}
		if ( ! $parent ) {
			array_splice( $doc, self::index_of( $doc, $node ), 1 );
			return $node;
		}
		array_splice( $parent->inner, $index, 1 );
		$seen = 0;
		$slot = -1;
		foreach ( $parent->inner_content as $i => $piece ) {
			if ( null === $piece && $seen++ === $index ) {
				$slot = $i;
				break;
			}
		}
		array_splice( $parent->inner_content, $slot, 1 );
		return $node;
	}

	/**
	 * Refuse to put blocks inside a divi/global-layout link (edit the Library item instead).
	 *
	 * @param Block[] $doc         Document.
	 * @param string  $parent_path Parent path ("" is the root).
	 */
	private static function refuse_global_parent( array $doc, string $parent_path ): void {
		if ( '' !== $parent_path && self::GLOBAL_LAYOUT === self::resolve( $doc, $parent_path )->name ) {
			self::fail( self::GLOBAL_MSG );
		}
	}

	/**
	 * Apply ops in order; each path resolves against the state the previous op left.
	 *
	 * @param Block[]                           $doc Document (changed in place).
	 * @param array<int, array<string, mixed>> $ops Ops: op, path, patch (stdClass), parent, index, markup.
	 * @return string[] Log lines.
	 * @throws \RuntimeException When an op fails.
	 */
	public static function apply_ops( array &$doc, array $ops ): array {
		$log = array();
		foreach ( array_values( $ops ) as $n => $op ) {
			$kind = (string) ( $op['op'] ?? '' );
			try {
				$index = isset( $op['index'] ) ? (int) $op['index'] : null;
				$at    = null === $index ? 'end' : (string) $index;
				switch ( $kind ) {
					case 'set_attrs':
						$b = self::resolve( $doc, (string) $op['path'] );
						if ( self::GLOBAL_LAYOUT === $b->name ) {
							self::fail( self::GLOBAL_MSG );
						}
						$patch    = $op['patch'] instanceof \stdClass ? $op['patch'] : Json::objectify( $op['patch'] ?? array() );
						$attrs    = self::merge_patch( $b->attrs, $patch );
						$b->attrs = $attrs instanceof \stdClass ? $attrs : new \stdClass();
						$b->dirty = true;
						$log[]    = "set_attrs {$op['path']} (" . self::short_name( $b->name ) . ')';
						break;
					case 'insert':
						$parent = (string) ( $op['parent'] ?? '' );
						self::refuse_global_parent( $doc, $parent );
						$blocks = self::parse_fragment( (string) $op['markup'] );
						self::insert_at( $doc, $parent, $index, $blocks );
						$log[] = 'insert ' . count( $blocks ) . ' block(s) under "' . ( '' !== $parent ? $parent : 'root' ) . "\" at $at";
						break;
					case 'replace':
						$blocks             = self::parse_fragment( (string) $op['markup'] );
						list( $parent, $i ) = self::split_path( (string) $op['path'] );
						self::remove_at( $doc, (string) $op['path'] );
						self::insert_at( $doc, $parent, $i, $blocks );
						$log[] = "replace {$op['path']} with " . count( $blocks ) . ' block(s)';
						break;
					case 'remove':
						$b     = self::remove_at( $doc, (string) $op['path'] );
						$log[] = "remove {$op['path']} (" . self::short_name( $b->name ) . ')';
						break;
					case 'move':
						$parent = (string) ( $op['parent'] ?? '' );
						self::refuse_global_parent( $doc, $parent );
						$b = self::remove_at( $doc, (string) $op['path'] );
						self::insert_at( $doc, $parent, $index, array( $b ) );
						$log[] = "move {$op['path']} → \"" . ( '' !== $parent ? $parent : 'root' ) . "\" at $at";
						break;
					default:
						self::fail( 'unknown op' );
				}
			} catch ( \Throwable $e ) {
				self::fail( "op #$n ($kind) failed: " . $e->getMessage() );
			}
		}
		return $log;
	}
}
