<?php
/**
 * WordPress block-comment grammar, parsed and serialized losslessly.
 *
 * PHP port of apps/mcp/src/blocks.ts. Attributes are decoded with objects as
 * stdClass, so `{}` and `[]` stay distinct. A block whose attributes were not
 * changed is written back with its original opener/closer bytes, so an
 * untouched page round-trips exactly.
 *
 * @package   MrDemonWolf\DiviMcp
 * @author    MrDemonWolf, Inc.
 * @copyright 2026 MrDemonWolf, Inc.
 * @license   GPL-3.0-or-later
 */

namespace MrDemonWolf\DiviMcp;

defined( 'ABSPATH' ) || exit;

/**
 * Block parser and serializer.
 */
final class Blocks {

	/**
	 * Parse post content into blocks.
	 *
	 * Each `<!--` is matched to its own first `-->`: serialized attributes never
	 * contain `--` (WordPress escapes it), so a block comment always ends there.
	 * That keeps the scan linear even for unclosed `<!-- wp:x {` openers.
	 *
	 * @param string $doc Post content.
	 * @return Block[]
	 * @throws \InvalidArgumentException On unbalanced markup or invalid attribute JSON.
	 */
	public static function parse( string $doc ): array {
		$top    = array();
		$stack  = array();
		$offset = 0;
		$search = 0;

		for ( ;; ) {
			$start = strpos( $doc, '<!--', $search );
			if ( false === $start ) {
				break;
			}
			$end = strpos( $doc, '-->', $start + 4 );
			if ( false === $end ) {
				break;
			}
			$candidate = substr( $doc, $start, $end + 3 - $start );
			$search    = $end + 3;
			$token     = self::match_token( $candidate );
			if ( null === $token ) {
				continue; // An ordinary HTML comment: stays part of the text.
			}
			self::add_text( $top, $stack, substr( $doc, $offset, $start - $offset ) );
			$offset = $start + strlen( $candidate );
			$name   = ( '' === $token['ns'] ? 'core/' : $token['ns'] ) . $token['name'];

			if ( $token['closer'] ) {
				$open = array_pop( $stack );
				if ( ! $open || $open->name !== $name ) {
					self::fail(
						"Unexpected closer <!-- /wp:$name --> at offset " . self::js_offset( $doc, $start )
						. ( $open ? " (open block is {$open->name})" : ' (nothing is open)' )
					);
				}
				$open->raw_close = $candidate;
				self::add_block( $top, $stack, $open );
				continue;
			}

			$attrs = new \stdClass();
			if ( null !== $token['json'] ) {
				try {
					$decoded = Json::decode( $token['json'] );
				} catch ( \InvalidArgumentException $e ) {
					self::fail( "Invalid attribute JSON on $name at offset " . self::js_offset( $doc, $start ) . ': ' . $e->getMessage() );
				}
				if ( ! $decoded instanceof \stdClass ) {
					self::fail( "Invalid attribute JSON on $name at offset " . self::js_offset( $doc, $start ) . ': not an object' );
				}
				$attrs = $decoded;
			}
			$block               = new Block( $name, $attrs );
			$block->self_closing = $token['void'];
			$block->raw_open     = $candidate;
			if ( $token['void'] ) {
				self::add_block( $top, $stack, $block );
			} else {
				$stack[] = $block;
			}
		}
		self::add_text( $top, $stack, substr( $doc, $offset ) );
		if ( $stack ) {
			self::fail( 'Unclosed block(s): ' . implode( ' > ', array_map( static fn( Block $b ) => (string) $b->name, $stack ) ) );
		}
		return $top;
	}

	/**
	 * Match one complete `<!-- ... -->` comment against the block-comment grammar
	 * (the tokenizer of @wordpress/block-serialization-default-parser, anchored).
	 *
	 * @param string $c Candidate comment, from `<!--` to its first `-->`.
	 * @return array{closer: bool, ns: string, name: string, json: string|null, void: bool}|null
	 */
	private static function match_token( string $c ): ?array {
		$ws = Json::WS;
		$ok = preg_match( '/^<!--' . $ws . '+(\/)?wp:([a-z][a-z0-9_-]*\/)?([a-z][a-z0-9_-]*)' . $ws . '+/u', $c, $m );
		if ( false === $ok ) {
			$ok = preg_match( '/^<!--\s+(\/)?wp:([a-z][a-z0-9_-]*\/)?([a-z][a-z0-9_-]*)\s+/', $c, $m );
		}
		if ( ! $ok ) {
			return null;
		}
		$rest = substr( $c, strlen( $m[0] ), -3 ); // Drop the prefix and the final "-->".
		$void = false;
		$json = null;
		if ( '' === $rest || '/' === $rest ) {
			$void = '/' === $rest;
		} elseif ( '{' === $rest[0] ) {
			if ( '/' === substr( $rest, -1 ) ) {
				$void = true;
				$rest = substr( $rest, 0, -1 );
			}
			$body = self::rtrim_ws( $rest );
			if ( $body === $rest || '}' !== substr( $body, -1 ) ) {
				return null; // Needs "}" then at least one whitespace character.
			}
			$json = $rest;
		} else {
			return null;
		}
		return array(
			'closer' => '/' === $m[1],
			'ns'     => $m[2] ?? '',
			'name'   => $m[3],
			'json'   => $json,
			'void'   => $void,
		);
	}

	/**
	 * Strip trailing JavaScript whitespace without a backtracking regex.
	 *
	 * @param string $s String.
	 */
	private static function rtrim_ws( string $s ): string {
		static $multi = array( "\xC2\xA0", "\xE1\x9A\x80", "\xE2\x80\xA8", "\xE2\x80\xA9", "\xE2\x80\xAF", "\xE2\x81\x9F", "\xE3\x80\x80", "\xEF\xBB\xBF" );
		for ( ;; ) {
			$len = strlen( $s );
			if ( 0 === $len ) {
				return $s;
			}
			$last = $s[ $len - 1 ];
			if ( ' ' === $last || ( $last >= "\x09" && $last <= "\x0D" ) ) {
				$s = substr( $s, 0, -1 );
				continue;
			}
			$tail = substr( $s, -3 );
			if ( strlen( $tail ) === 3 && "\xE2\x80" === substr( $tail, 0, 2 ) && $tail[2] >= "\x80" && $tail[2] <= "\x8A" ) {
				$s = substr( $s, 0, -3 );
				continue;
			}
			foreach ( $multi as $seq ) {
				if ( substr( $s, -strlen( $seq ) ) === $seq ) {
					$s = substr( $s, 0, -strlen( $seq ) );
					continue 2;
				}
			}
			return $s;
		}
	}

	/**
	 * Offset in UTF-16 code units, as JavaScript reports it.
	 *
	 * @param string $doc  Document.
	 * @param int    $byte Byte offset.
	 */
	private static function js_offset( string $doc, int $byte ): int {
		return Json::js_length( substr( $doc, 0, $byte ) );
	}

	/**
	 * Throw a parse error.
	 *
	 * @param string $message Plain-text message.
	 * @return never
	 * @throws \InvalidArgumentException Always.
	 */
	private static function fail( string $message ) {
		// phpcs:ignore WordPress.Security.EscapeOutput.ExceptionNotEscaped -- plain-text message for the MCP client, never HTML output.
		throw new \InvalidArgumentException( $message );
	}

	/**
	 * Append freeform text to the open block or the top level.
	 *
	 * @param Block[] $top   Top-level blocks.
	 * @param Block[] $stack Open blocks.
	 * @param string  $text  Text.
	 */
	private static function add_text( array &$top, array $stack, string $text ): void {
		if ( '' === $text ) {
			return;
		}
		$parent = end( $stack );
		if ( $parent ) {
			$parent->inner_content[] = $text;
			return;
		}
		$b                = new Block( null );
		$b->inner_content = array( $text );
		$top[]            = $b;
	}

	/**
	 * Append a finished block to the open block or the top level.
	 *
	 * @param Block[] $top   Top-level blocks.
	 * @param Block[] $stack Open blocks.
	 * @param Block   $b     Block.
	 */
	private static function add_block( array &$top, array $stack, Block $b ): void {
		$parent = end( $stack );
		if ( $parent ) {
			$parent->inner[]         = $b;
			$parent->inner_content[] = null;
			return;
		}
		$top[] = $b;
	}

	/**
	 * WordPress core's attribute encoding (serialize_block_attributes), from JavaScript's JSON.stringify.
	 *
	 * @param \stdClass $attrs Attributes.
	 */
	public static function serialize_attrs( \stdClass $attrs ): string {
		$json = str_replace(
			array( '--', '<', '>', '&' ),
			array( '\\u002d\\u002d', '\\u003c', '\\u003e', '\\u0026' ),
			Json::encode( $attrs )
		);
		// Escaped quotes inside strings become ". Match `\\` pairs first so a
		// string ending in a backslash is not misread as `\"`.
		return (string) preg_replace_callback(
			'/\\\\\\\\|\\\\"/',
			static fn( array $m ) => '\\"' === $m[0] ? '\\u0022' : $m[0],
			$json
		);
	}

	/**
	 * Name as written in markup (core blocks without their namespace).
	 *
	 * @param string $name Full name.
	 */
	private static function display_name( string $name ): string {
		return 0 === strpos( $name, 'core/' ) ? substr( $name, 5 ) : $name;
	}

	/**
	 * Serialize one block, reusing original bytes unless it is dirty.
	 *
	 * @param Block $b Block.
	 */
	public static function serialize_block( Block $b ): string {
		if ( null === $b->name ) {
			return implode( '', array_map( 'strval', $b->inner_content ) );
		}
		if ( ! $b->dirty && null !== $b->raw_open && '' !== $b->raw_open ) {
			$open = $b->raw_open;
		} else {
			$has  = (bool) get_object_vars( $b->attrs );
			$open = '<!-- wp:' . self::display_name( $b->name ) . ' ' . ( $has ? self::serialize_attrs( $b->attrs ) . ' ' : '' ) . ( $b->self_closing ? '/-->' : '-->' );
		}
		if ( $b->self_closing ) {
			return $open;
		}
		$i    = 0;
		$body = '';
		foreach ( $b->inner_content as $piece ) {
			$body .= null === $piece ? self::serialize_block( $b->inner[ $i++ ] ) : $piece;
		}
		return $open . $body . ( $b->raw_close ?? '<!-- /wp:' . self::display_name( $b->name ) . ' -->' );
	}

	/**
	 * Serialize a list of blocks.
	 *
	 * @param Block[] $blocks Blocks.
	 */
	public static function serialize( array $blocks ): string {
		return implode( '', array_map( array( self::class, 'serialize_block' ), $blocks ) );
	}

	/**
	 * Wrap blocks in Divi's page-level placeholder unless already wrapped.
	 *
	 * @param string $markup Markup.
	 */
	public static function ensure_placeholder( string $markup ): string {
		$named = array_values( array_filter( self::parse( $markup ), static fn( Block $b ) => null !== $b->name ) );
		if ( 1 === count( $named ) && 'divi/placeholder' === $named[0]->name ) {
			return $markup;
		}
		return "<!-- wp:divi/placeholder -->\n" . Json::js_trim( $markup ) . "\n<!-- /wp:divi/placeholder -->";
	}
}
