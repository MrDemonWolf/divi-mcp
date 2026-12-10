<?php
/**
 * Global colors and design variables, written through Divi's own GlobalData
 * API (sanitization, Divi's variables lock and stale check, CSS cache flush).
 * Every write takes a site-wide "design" snapshot first.
 *
 * @package MrDemonWolf\DiviMcp
 * @copyright 2026 MrDemonWolf, Inc.
 * @license   GPL-3.0-or-later
 */

namespace MrDemonWolf\DiviMcp;

use WP_Error;

defined( 'ABSPATH' ) || exit;

final class Design {

	private const GLOBAL_DATA = '\ET\Builder\Packages\GlobalData\GlobalData';

	public const VARIABLE_TYPES = array( 'numbers', 'strings', 'images', 'links', 'colors', 'fonts', 'gradients' );

	public static function available(): bool {
		return class_exists( self::GLOBAL_DATA ) && method_exists( self::GLOBAL_DATA, 'set_global_variables' );
	}

	public static function can_manage(): bool {
		return current_user_can( 'edit_theme_options' );
	}

	/**
	 * Current colors and variables as plain arrays. Divi returns each variable
	 * type as a stdClass (for JSON), which would read as "empty" to array code
	 * and drop existing ids from a merge.
	 */
	public static function current(): array {
		$gd = self::GLOBAL_DATA;
		return array(
			'colors'    => self::to_array( $gd::get_global_colors() ),
			'variables' => self::to_array( $gd::get_global_variables() ),
			'presets'   => Presets::data(),
		);
	}

	/** @param mixed $value Arrays and objects, nested. */
	private static function to_array( $value ): array {
		$decoded = json_decode( (string) wp_json_encode( $value ), true );
		return is_array( $decoded ) ? $decoded : array();
	}

	/**
	 * Upsert colors and/or variables. null deletes a custom entry.
	 *
	 * @param array<string,mixed>|null $colors    gcid => {color,label?,status?}|null.
	 * @param array<string,mixed>|null $variables type => (gvid => {value,label?,status?}|null).
	 * @return array<string,mixed>|WP_Error
	 */
	public static function write( ?array $colors, ?array $variables, string $reason ) {
		if ( ! self::available() ) {
			return new WP_Error( 'mdw_dmcp_no_divi5', 'Divi 5 global data is not available on this site.', array( 'status' => 501 ) );
		}
		$gd      = self::GLOBAL_DATA;
		$current = self::current();

		$new_colors = null;
		if ( null !== $colors ) {
			$new_colors = self::merge_colors( (array) $current['colors'], $colors );
			if ( is_wp_error( $new_colors ) ) {
				return $new_colors;
			}
		}
		$new_variables = null;
		if ( null !== $variables ) {
			if ( ! function_exists( 'et_pb_is_allowed' ) || ! et_pb_is_allowed( 'variables_manager' ) ) {
				return new WP_Error( 'mdw_dmcp_variables_forbidden', 'Divi\'s role editor does not allow this user to manage design variables.', array( 'status' => 403 ) );
			}
			$new_variables = self::merge_variables( (array) $current['variables'], $variables );
			if ( is_wp_error( $new_variables ) ) {
				return $new_variables;
			}
		}

		$snapshot_id = Snapshots::create_design( $current, 'design: ' . $reason );
		if ( is_wp_error( $snapshot_id ) ) {
			return $snapshot_id;
		}

		if ( null !== $new_variables ) {
			// Passing what we read makes Divi refuse if someone saved in between.
			$error = self::with_sqlite_lock( static fn() => $gd::set_global_variables( $new_variables, (array) $current['variables'] ) );
			if ( is_wp_error( $error ) ) {
				wp_delete_post( (int) $snapshot_id, true );
				return $error;
			}
		}
		if ( null !== $new_colors ) {
			$gd::set_global_colors( $new_colors );
		}

		$now = self::current();
		unset( $now['presets'] ); // Large; read them with GET /presets.
		return array( 'snapshot_id' => $snapshot_id ) + $now;
	}

	/**
	 * Put a design snapshot back through the same APIs.
	 *
	 * @param array<string,mixed> $saved Snapshot state.
	 * @return array<string,mixed>|WP_Error
	 */
	public static function restore( array $saved ) {
		$gd = self::GLOBAL_DATA;
		if ( ! self::available() ) {
			return new WP_Error( 'mdw_dmcp_no_divi5', 'Divi 5 global data is not available on this site.', array( 'status' => 501 ) );
		}
		$undo = Snapshots::create_design( self::current(), 'before design restore' );
		if ( is_wp_error( $undo ) ) {
			return $undo;
		}
		if ( isset( $saved['variables'] ) && is_array( $saved['variables'] ) ) {
			$variables = $saved['variables'];
			// Variables added after the snapshot cannot be removed (Divi rejects
			// missing ids), so archive them instead.
			$now = self::current()['variables'];
			foreach ( (array) $now as $type => $items ) {
				foreach ( (array) $items as $id => $item ) {
					if ( is_array( $item ) && 0 === strpos( (string) $id, 'gvid-' ) && ! isset( $variables[ $type ][ $id ] ) ) {
						$variables[ $type ][ $id ] = array_merge( $item, array( 'status' => 'archived' ) );
					}
				}
			}
			$error = self::with_sqlite_lock( static fn() => $gd::set_global_variables( $variables ) );
			if ( is_wp_error( $error ) ) {
				return $error;
			}
		}
		if ( isset( $saved['colors'] ) && is_array( $saved['colors'] ) ) {
			$gd::set_global_colors( $saved['colors'] );
		}
		if ( isset( $saved['presets'] ) && is_array( $saved['presets'] ) ) {
			Presets::restore( $saved['presets'] );
		}
		$now = self::current();
		unset( $now['presets'] );
		return array( 'snapshot_id' => $undo ) + $now;
	}

	/**
	 * Divi guards variable saves with MySQL GET_LOCK. On SQLite (WordPress
	 * Studio, Playground) the driver answers "1=1", which Divi reads as "busy",
	 * so variables can never be saved there. Divi exposes a filter to supply
	 * the lock result: take our own atomic lock (a unique option row) and
	 * report it to Divi, for this call only. MySQL keeps Divi's own lock.
	 *
	 * @param callable $save Runs Divi's save.
	 * @return mixed The save's return value, or WP_Error when busy.
	 */
	private static function with_sqlite_lock( callable $save ) {
		if ( ! defined( 'DB_ENGINE' ) || 'sqlite' !== DB_ENGINE ) {
			return $save();
		}
		$name   = 'mdw_dmcp_lock_design';
		$locked = add_option( $name, time() + 30, '', false );
		if ( ! $locked ) {
			// Someone holds it; take it over only if it has expired.
			wp_cache_delete( $name, 'options' );
			if ( (int) get_option( $name, 0 ) < time() ) {
				delete_option( $name );
				$locked = add_option( $name, time() + 30, '', false );
			}
		}
		if ( ! $locked ) {
			return new WP_Error( 'mdw_dmcp_locked', 'Another design save is in progress.', array( 'status' => 409 ) );
		}
		$grant = static fn() => '1';
		add_filter( 'et_builder_5_global_variables_got_lock', $grant );
		try {
			return $save();
		} finally {
			remove_filter( 'et_builder_5_global_variables_got_lock', $grant );
			delete_option( $name );
		}
	}

	/** @return array<string,mixed>|WP_Error */
	private static function merge_colors( array $current, array $changes ) {
		$now = gmdate( 'Y-m-d\TH:i:s.000\Z' );
		foreach ( $changes as $id => $change ) {
			$id = (string) $id;
			if ( ! preg_match( '/^gcid-[a-z0-9-]{1,64}$/', $id ) ) {
				return new WP_Error( 'mdw_dmcp_bad_color_id', "Color ids look like gcid-brand-navy; got \"{$id}\".", array( 'status' => 400 ) );
			}
			$is_customizer = isset( $current[ $id ]['folder'] ) && 'customizer' === $current[ $id ]['folder'];
			if ( null === $change ) {
				if ( $is_customizer ) {
					return new WP_Error( 'mdw_dmcp_color_locked', "{$id} is a built-in Customizer color; change it instead of deleting it.", array( 'status' => 400 ) );
				}
				unset( $current[ $id ] );
				continue;
			}
			if ( ! is_array( $change ) || ! isset( $change['color'] ) || ! is_string( $change['color'] ) ) {
				return new WP_Error( 'mdw_dmcp_bad_color', "{$id} needs a color value, e.g. {\"color\":\"#0A1633\"}.", array( 'status' => 400 ) );
			}
			$current[ $id ] = array_merge(
				isset( $current[ $id ] ) && is_array( $current[ $id ] ) ? $current[ $id ] : array(
					'status'      => 'active',
					'usedInPosts' => array(),
				),
				array_filter(
					array(
						'color'       => $change['color'],
						'label'       => isset( $change['label'] ) ? sanitize_text_field( (string) $change['label'] ) : null,
						'status'      => isset( $change['status'] ) && in_array( $change['status'], array( 'active', 'inactive' ), true ) ? $change['status'] : null,
						'lastUpdated' => $now,
					),
					static fn( $v ) => null !== $v
				)
			);
		}
		return $current;
	}

	/** @return array<string,mixed>|WP_Error */
	private static function merge_variables( array $current, array $changes ) {
		foreach ( $changes as $type => $entries ) {
			if ( ! in_array( $type, self::VARIABLE_TYPES, true ) || ! is_array( $entries ) ) {
				return new WP_Error( 'mdw_dmcp_bad_variable_type', 'Variable types: ' . implode( ', ', self::VARIABLE_TYPES ), array( 'status' => 400 ) );
			}
			$bucket = isset( $current[ $type ] ) && is_array( $current[ $type ] ) ? $current[ $type ] : array();
			$order  = count( $bucket );
			foreach ( $entries as $id => $change ) {
				$id = (string) $id;
				if ( ! preg_match( '/^(gvid-[a-z0-9-]{1,64}|--et_global_[a-z_]{1,40})$/', $id ) ) {
					return new WP_Error( 'mdw_dmcp_bad_variable_id', "Variable ids look like gvid-heading-size; got \"{$id}\".", array( 'status' => 400 ) );
				}
				if ( null === $change ) {
					// Divi never drops a variable id; removing one means archiving it.
					if ( isset( $bucket[ $id ] ) && is_array( $bucket[ $id ] ) ) {
						$bucket[ $id ]['status'] = 'archived';
					}
					continue;
				}
				if ( ! is_array( $change ) || ! array_key_exists( 'value', $change ) ) {
					return new WP_Error( 'mdw_dmcp_bad_variable', "{$type}.{$id} needs a value.", array( 'status' => 400 ) );
				}
				$existing      = isset( $bucket[ $id ] ) && is_array( $bucket[ $id ] ) ? $bucket[ $id ] : array(
					'id'     => $id,
					'status' => 'active',
					'order'  => ++$order,
				);
				$bucket[ $id ] = array_merge(
					$existing,
					array_filter(
						array(
							'value' => $change['value'],
							'label' => isset( $change['label'] ) ? sanitize_text_field( (string) $change['label'] ) : ( $existing['label'] ?? $id ),
						),
						static fn( $v ) => null !== $v
					)
				);
			}
			$current[ $type ] = $bucket;
		}
		return $current;
	}
}
