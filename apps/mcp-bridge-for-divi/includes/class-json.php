<?php
/**
 * JSON the way JavaScript reads and writes it.
 *
 * Block attributes are decoded with objects kept as stdClass and lists as
 * arrays, so `{}` and `[]` stay distinct. Encoding follows JSON.stringify:
 * integer-like keys first in ascending order, numbers in JavaScript's
 * shortest form, and the same string escapes. That keeps re-serialized
 * blocks byte-identical to what the TypeScript server writes.
 *
 * @package   MrDemonWolf\DiviMcp
 * @author    MrDemonWolf, Inc.
 * @copyright 2026 MrDemonWolf, Inc.
 * @license   GPL-3.0-or-later
 */

namespace MrDemonWolf\DiviMcp;

defined( 'ABSPATH' ) || exit;

/**
 * JavaScript-compatible JSON helpers.
 */
final class Json {

	/** JavaScript's \s, as a PCRE class (use with the u modifier). */
	const WS = '[\x{0009}-\x{000d}\x{0020}\x{00a0}\x{1680}\x{2000}-\x{200a}\x{2028}\x{2029}\x{202f}\x{205f}\x{3000}\x{feff}]';

	/**
	 * Decode JSON with objects as stdClass.
	 *
	 * @param string $json JSON text.
	 * @return mixed
	 * @throws \InvalidArgumentException When the JSON is invalid.
	 */
	public static function decode( string $json ) {
		$value = json_decode( $json, false, 100000, JSON_INVALID_UTF8_SUBSTITUTE );
		if ( JSON_ERROR_NONE !== json_last_error() ) {
			self::fail( json_last_error_msg() );
		}
		return $value;
	}

	/**
	 * Throw with a plain-text message.
	 *
	 * @param string $message Message.
	 * @return never
	 * @throws \InvalidArgumentException Always.
	 */
	private static function fail( string $message ) {
		// phpcs:ignore WordPress.Security.EscapeOutput.ExceptionNotEscaped -- plain-text message for the MCP client, never HTML output.
		throw new \InvalidArgumentException( $message );
	}

	/**
	 * Own keys in JavaScript order: array-index keys ascending, then the rest in insertion order.
	 *
	 * @param \stdClass $obj Object.
	 * @return string[]
	 */
	public static function keys( \stdClass $obj ): array {
		$index = array();
		$other = array();
		foreach ( get_object_vars( $obj ) as $key => $unused ) {
			$key = (string) $key;
			if ( preg_match( '/^(0|[1-9][0-9]{0,9})$/', $key ) && (int) $key <= 4294967294 ) {
				$index[] = $key;
			} else {
				$other[] = $key;
			}
		}
		usort( $index, static fn( $a, $b ) => (int) $a <=> (int) $b );
		return array_merge( $index, $other );
	}

	/**
	 * A property of an object, or null.
	 *
	 * @param \stdClass $obj Object.
	 * @param string    $key Key.
	 * @return mixed
	 */
	public static function prop( \stdClass $obj, string $key ) {
		$vars = get_object_vars( $obj );
		return array_key_exists( $key, $vars ) ? $vars[ $key ] : null;
	}

	/**
	 * Whether an object has an own property.
	 *
	 * @param \stdClass $obj Object.
	 * @param string    $key Key.
	 */
	public static function has( \stdClass $obj, string $key ): bool {
		return array_key_exists( $key, get_object_vars( $obj ) );
	}

	/**
	 * JavaScript truthiness of a decoded JSON value.
	 *
	 * @param mixed $value Value.
	 */
	public static function truthy( $value ): bool {
		if ( is_array( $value ) || is_object( $value ) ) {
			return true;
		}
		if ( is_float( $value ) && is_nan( $value ) ) {
			return false;
		}
		return (bool) $value;
	}

	/**
	 * JSON.stringify( value ) or JSON.stringify( value, null, indent ).
	 *
	 * @param mixed $value  Value (stdClass objects, list arrays, scalars).
	 * @param int   $indent Spaces per level; 0 for compact output.
	 */
	public static function encode( $value, int $indent = 0 ): string {
		return self::encode_value( $value, $indent, 0 );
	}

	/**
	 * Encode one value.
	 *
	 * @param mixed $value  Value.
	 * @param int   $indent Indent width.
	 * @param int   $level  Nesting level.
	 */
	private static function encode_value( $value, int $indent, int $level ): string {
		if ( null === $value ) {
			return 'null';
		}
		if ( true === $value ) {
			return 'true';
		}
		if ( false === $value ) {
			return 'false';
		}
		if ( is_int( $value ) || is_float( $value ) ) {
			return self::number( $value );
		}
		if ( is_string( $value ) ) {
			return self::string( $value );
		}
		$pad   = $indent ? "\n" . str_repeat( ' ', $indent * ( $level + 1 ) ) : '';
		$close = $indent ? "\n" . str_repeat( ' ', $indent * $level ) : '';
		$colon = $indent ? ': ' : ':';
		if ( $value instanceof \stdClass ) {
			$parts = array();
			foreach ( self::keys( $value ) as $key ) {
				$parts[] = $pad . self::string( $key ) . $colon . self::encode_value( self::prop( $value, $key ), $indent, $level + 1 );
			}
			return $parts ? '{' . implode( ',', $parts ) . $close . '}' : '{}';
		}
		if ( is_array( $value ) ) {
			if ( ! self::is_list( $value ) ) {
				return self::encode_value( (object) $value, $indent, $level );
			}
			$parts = array();
			foreach ( $value as $item ) {
				$parts[] = $pad . self::encode_value( $item, $indent, $level + 1 );
			}
			return $parts ? '[' . implode( ',', $parts ) . $close . ']' : '[]';
		}
		return 'null';
	}

	/**
	 * Whether an array is a list (keys 0..n-1 in order).
	 *
	 * @param array<mixed> $value Array.
	 */
	public static function is_list( array $value ): bool {
		$i = 0;
		foreach ( $value as $key => $unused ) {
			if ( $key !== $i++ ) {
				return false;
			}
		}
		return true;
	}

	/**
	 * A string literal with JSON.stringify's escapes.
	 *
	 * @param string $value String.
	 */
	public static function string( string $value ): string {
		$out = wp_json_encode( $value, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_LINE_TERMINATORS | JSON_INVALID_UTF8_SUBSTITUTE );
		return false === $out ? '""' : $out;
	}

	/**
	 * A number the way JavaScript prints it (shortest round-trip form).
	 *
	 * @param int|float $value Number.
	 */
	public static function number( $value ): string {
		if ( is_int( $value ) ) {
			if ( $value <= 9007199254740992 && $value >= -9007199254740992 ) {
				return (string) $value;
			}
			$value = (float) $value;
		}
		if ( ! is_finite( $value ) ) {
			return 'null';
		}
		if ( 0.0 === $value ) {
			return '0';
		}
		$sign = $value < 0 ? '-' : '';
		$abs  = abs( $value );
		for ( $precision = 0; $precision < 17; $precision++ ) {
			$repr = sprintf( '%.' . $precision . 'e', $abs );
			if ( (float) $repr === $abs ) {
				break;
			}
		}
		$repr                   = sprintf( '%.' . $precision . 'e', $abs );
		list( $mantissa, $exp ) = explode( 'e', $repr );
		$digits                 = rtrim( str_replace( '.', '', $mantissa ), '0' );
		$k                      = strlen( $digits );
		$n                      = (int) $exp + 1;
		if ( $k <= $n && $n <= 21 ) {
			return $sign . $digits . str_repeat( '0', $n - $k );
		}
		if ( 0 < $n && $n <= 21 ) {
			return $sign . substr( $digits, 0, $n ) . '.' . substr( $digits, $n );
		}
		if ( -6 < $n && $n <= 0 ) {
			return $sign . '0.' . str_repeat( '0', -$n ) . $digits;
		}
		$e = $n - 1;
		return $sign . $digits[0] . ( $k > 1 ? '.' . substr( $digits, 1 ) : '' ) . 'e' . ( $e < 0 ? '-' : '+' ) . abs( $e );
	}

	/**
	 * Associative arrays (as WordPress decodes request JSON) back to stdClass objects.
	 * An empty array becomes {}, since `{}` and `[]` cannot be told apart any more.
	 *
	 * @param mixed $value Value.
	 * @return mixed
	 */
	public static function objectify( $value ) {
		if ( $value instanceof \stdClass ) {
			$out = new \stdClass();
			foreach ( get_object_vars( $value ) as $key => $item ) {
				$out->{$key} = self::objectify( $item );
			}
			return $out;
		}
		if ( ! is_array( $value ) ) {
			return $value;
		}
		if ( $value && self::is_list( $value ) ) {
			return array_map( array( self::class, 'objectify' ), $value );
		}
		$out = new \stdClass();
		foreach ( $value as $key => $item ) {
			$out->{$key} = self::objectify( $item );
		}
		return $out;
	}

	/**
	 * stdClass objects to associative arrays (for comparing with request input).
	 *
	 * @param mixed $value Value.
	 * @return mixed
	 */
	public static function to_assoc( $value ) {
		if ( $value instanceof \stdClass ) {
			$value = get_object_vars( $value );
		}
		return is_array( $value ) ? array_map( array( self::class, 'to_assoc' ), $value ) : $value;
	}

	/**
	 * Length in UTF-16 code units (JavaScript's String#length).
	 *
	 * @param string $value UTF-8 string.
	 */
	public static function js_length( string $value ): int {
		$chars = preg_match_all( '/./us', $value );
		if ( false === $chars ) {
			return strlen( $value );
		}
		$astral = preg_match_all( '/[\x{10000}-\x{10FFFF}]/u', $value );
		return $chars + (int) $astral;
	}

	/**
	 * The first $units UTF-16 code units (JavaScript's slice(0, n)). A surrogate
	 * pair that would be split is left out whole.
	 *
	 * @param string $value UTF-8 string.
	 * @param int    $units Code units to keep.
	 */
	public static function js_head( string $value, int $units ): string {
		$chars = preg_split( '//u', $value, -1, PREG_SPLIT_NO_EMPTY );
		if ( false === $chars ) {
			return substr( $value, 0, $units );
		}
		$out  = '';
		$used = 0;
		foreach ( $chars as $char ) {
			$width = strlen( $char ) === 4 ? 2 : 1;
			if ( $used + $width > $units ) {
				break;
			}
			$out  .= $char;
			$used += $width;
		}
		return $out;
	}

	/**
	 * JavaScript's String#trim (its whitespace set, not PHP's).
	 *
	 * @param string $value String.
	 */
	public static function js_trim( string $value ): string {
		$out = preg_replace( '/^' . self::WS . '+|' . self::WS . '+$/uD', '', $value );
		return null === $out ? trim( $value ) : $out;
	}

	/**
	 * Replace runs of JavaScript whitespace.
	 *
	 * @param string $value   String.
	 * @param string $replace Replacement.
	 */
	public static function collapse_ws( string $value, string $replace = ' ' ): string {
		$out = preg_replace( '/' . self::WS . '+/u', $replace, $value );
		return null === $out ? (string) preg_replace( '/\s+/', $replace, $value ) : $out;
	}

	/**
	 * Lower-case like String#toLowerCase where mbstring is available.
	 *
	 * @param string $value String.
	 */
	public static function lower( string $value ): string {
		return function_exists( 'mb_strtolower' ) ? mb_strtolower( $value, 'UTF-8' ) : strtolower( $value );
	}
}
