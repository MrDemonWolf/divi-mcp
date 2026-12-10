<?php
/**
 * Divi 5 presets through Divi's own GlobalPreset API.
 *
 * - import: Divi's import path (dedupes, remaps ids, creates module defaults).
 * - update: patch one existing preset's attrs/name, or make it the default.
 * Every write takes the site-wide design snapshot (colors, variables, presets).
 *
 * @package MrDemonWolf\DiviMcp
 * @copyright 2026 MrDemonWolf, Inc.
 * @license   GPL-3.0-or-later
 */

namespace MrDemonWolf\DiviMcp;

use WP_Error;

defined( 'ABSPATH' ) || exit;

final class Presets {

	private const GLOBAL_PRESET = '\ET\Builder\Packages\GlobalData\GlobalPreset';

	public static function available(): bool {
		return class_exists( self::GLOBAL_PRESET ) && method_exists( self::GLOBAL_PRESET, 'process_presets_for_import' );
	}

	/** @return array<string,mixed> Full preset data as plain arrays. */
	public static function data(): array {
		if ( ! self::available() ) {
			return array();
		}
		$gp      = self::GLOBAL_PRESET;
		$decoded = json_decode( (string) wp_json_encode( $gp::get_data() ), true );
		return is_array( $decoded ) ? $decoded : array();
	}

	/**
	 * Compact listing: per kind and module, the default id and each item's name
	 * and the top-level attribute groups it sets.
	 *
	 * @return array<string,mixed>
	 */
	public static function summary( string $module = '' ): array {
		$out = array();
		foreach ( array( 'module', 'group' ) as $kind ) {
			foreach ( (array) ( self::data()[ $kind ] ?? array() ) as $name => $entry ) {
				if ( '' !== $module && $name !== $module ) {
					continue;
				}
				$items = array();
				foreach ( (array) ( $entry['items'] ?? array() ) as $id => $item ) {
					$items[] = array(
						'id'        => (string) $id,
						'name'      => (string) ( $item['name'] ?? '' ),
						'sets'      => array_keys( (array) ( $item['attrs'] ?? array() ) ),
						'isDefault' => ( $entry['default'] ?? '' ) === (string) $id,
					);
				}
				$out[ $kind ][ $name ] = $items;
			}
		}
		return $out;
	}

	/** @return array<string,mixed> Presets used by one post's content (Divi's own subset). */
	public static function used_in( string $content ): array {
		if ( ! self::available() ) {
			return array();
		}
		$gp      = self::GLOBAL_PRESET;
		$decoded = json_decode( (string) wp_json_encode( $gp::get_data_used_in_content( $content ) ), true );
		return is_array( $decoded ) ? $decoded : array();
	}

	/**
	 * Import presets (GlobalData.Presets.Items shape) through Divi.
	 *
	 * @param array<string,mixed> $presets Incoming presets.
	 * @return array<string,mixed>|WP_Error
	 */
	public static function import( array $presets, string $reason ) {
		if ( ! self::available() ) {
			return new WP_Error( 'mdw_dmcp_no_presets', 'Divi 5 presets are not available on this site.', array( 'status' => 501 ) );
		}
		$shape = self::check_shape( $presets );
		if ( is_wp_error( $shape ) ) {
			return $shape;
		}
		$snapshot = Snapshots::create_design( Design::current(), 'presets: ' . $reason );
		if ( is_wp_error( $snapshot ) ) {
			return $snapshot;
		}
		$gp  = self::GLOBAL_PRESET;
		$res = $gp::process_presets_for_import( $presets, true );
		return array(
			'snapshot_id'        => $snapshot,
			'preset_id_mappings' => $res['preset_id_mappings'] ?? array(),
		);
	}

	/**
	 * Patch one existing preset.
	 *
	 * @param array<string,mixed>|null $attrs_patch JSON merge patch for the preset's attrs.
	 * @return array<string,mixed>|WP_Error
	 */
	public static function update( string $kind, string $name, string $id, ?array $attrs_patch, ?string $label, bool $make_default, string $reason ) {
		if ( ! self::available() ) {
			return new WP_Error( 'mdw_dmcp_no_presets', 'Divi 5 presets are not available on this site.', array( 'status' => 501 ) );
		}
		$data = self::data();
		if ( ! isset( $data[ $kind ][ $name ]['items'][ $id ] ) || ! is_array( $data[ $kind ][ $name ]['items'][ $id ] ) ) {
			return new WP_Error( 'mdw_dmcp_no_preset', "No {$kind} preset {$id} for {$name}.", array( 'status' => 404 ) );
		}
		$snapshot = Snapshots::create_design( Design::current(), 'presets: ' . $reason );
		if ( is_wp_error( $snapshot ) ) {
			return $snapshot;
		}
		$item = $data[ $kind ][ $name ]['items'][ $id ];
		if ( null !== $attrs_patch ) {
			$item['attrs'] = self::merge_patch( (array) ( $item['attrs'] ?? array() ), $attrs_patch );
		}
		if ( null !== $label ) {
			$item['name'] = sanitize_text_field( $label );
		}
		$item['updated']                        = time() * 1000;
		$data[ $kind ][ $name ]['items'][ $id ] = $item;
		if ( $make_default ) {
			$data[ $kind ][ $name ]['default'] = $id;
		}
		$gp = self::GLOBAL_PRESET;
		$gp::save_data( $data );
		return array(
			'snapshot_id' => $snapshot,
			'preset'      => $item,
		);
	}

	/** Restore a full preset set from a design snapshot. */
	public static function restore( array $presets ): void {
		if ( self::available() ) {
			$gp = self::GLOBAL_PRESET;
			$gp::save_data( $presets );
		}
	}

	/** @return true|WP_Error */
	private static function check_shape( array $presets ) {
		foreach ( $presets as $kind => $modules ) {
			if ( ! in_array( $kind, array( 'module', 'group' ), true ) || ! is_array( $modules ) ) {
				return new WP_Error( 'mdw_dmcp_bad_presets', 'Presets look like {"module": {"divi/button": {"items": {"<id>": {...}}}}} (kinds: module, group).', array( 'status' => 400 ) );
			}
			foreach ( $modules as $name => $entry ) {
				if ( ! is_array( $entry ) || ! isset( $entry['items'] ) || ! is_array( $entry['items'] ) ) {
					return new WP_Error( 'mdw_dmcp_bad_presets', "{$kind}.{$name} needs an items object.", array( 'status' => 400 ) );
				}
				foreach ( $entry['items'] as $id => $item ) {
					if ( ! is_array( $item ) || ! isset( $item['attrs'] ) || ! is_array( $item['attrs'] ) || ! preg_match( '/^[A-Za-z0-9_-]{1,64}$/', (string) $id ) ) {
						return new WP_Error( 'mdw_dmcp_bad_presets', "{$kind}.{$name}.items.{$id} needs a simple id and an attrs object.", array( 'status' => 400 ) );
					}
				}
			}
		}
		return true;
	}

	/** RFC 7396 merge patch. */
	private static function merge_patch( array $target, array $patch ): array {
		foreach ( $patch as $key => $value ) {
			if ( null === $value ) {
				unset( $target[ $key ] );
			} elseif ( is_array( $value ) && array_keys( $value ) !== range( 0, count( $value ) - 1 ) && isset( $target[ $key ] ) && is_array( $target[ $key ] ) ) {
				$target[ $key ] = self::merge_patch( $target[ $key ], $value );
			} else {
				$target[ $key ] = $value;
			}
		}
		return $target;
	}
}
