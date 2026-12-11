<?php
/**
 * Secure Custom Fields (SCF): field groups, custom post types, taxonomies and
 * field values, through SCF's own API.
 *
 * Definitions are read and written the way SCF's own Tools → Export/Import
 * screen does it (acf_prepare_internal_post_type_for_export(),
 * acf_import_internal_post_type()). Every definition import takes a site-wide
 * snapshot of what it replaces, so divi_snapshots id=0 undoes it. Value writes
 * are checksum-guarded, validated by SCF, snapshotted and read back.
 *
 * Works with any SCF (or ACF) that provides these functions; nothing is
 * pinned to a version.
 *
 * @package   MrDemonWolf\DiviMcp
 * @author    MrDemonWolf, Inc.
 * @copyright 2026 MrDemonWolf, Inc.
 * @license   GPL-3.0-or-later
 */

namespace MrDemonWolf\DiviMcp;

use WP_Error;

defined( 'ABSPATH' ) || exit;

/**
 * SCF helpers.
 */
final class Fields {

	/** Internal post type => key prefix SCF uses for that definition kind. */
	const KINDS = array(
		'acf-field-group' => 'group_',
		'acf-post-type'   => 'post_type_',
		'acf-taxonomy'    => 'taxonomy_',
	);

	/** Field types whose value lives in one meta row (plus SCF's reference row). */
	const SIMPLE_TYPES = array(
		'text',
		'textarea',
		'number',
		'range',
		'email',
		'url',
		'password',
		'wysiwyg',
		'oembed',
		'select',
		'checkbox',
		'radio',
		'button_group',
		'true_false',
		'link',
		'post_object',
		'page_link',
		'relationship',
		'taxonomy',
		'user',
		'image',
		'file',
		'gallery',
		'date_picker',
		'date_time_picker',
		'time_picker',
		'color_picker',
		'icon_picker',
		'google_map',
	);

	const MAX_ITEMS = 50;

	public static function available(): bool {
		foreach ( array( 'acf_get_setting', 'acf_get_internal_post_type_posts', 'acf_prepare_internal_post_type_for_export', 'acf_import_internal_post_type', 'acf_get_internal_post_type_post', 'acf_get_fields', 'acf_get_field_groups', 'acf_validate_value', 'update_field' ) as $fn ) {
			if ( ! function_exists( $fn ) ) {
				return false;
			}
		}
		return true;
	}

	/** Who may change field groups, post types and taxonomies: SCF's own admin capability. */
	public static function can_manage(): bool {
		$cap = function_exists( 'acf_get_setting' ) ? (string) acf_get_setting( 'capability' ) : 'manage_options';
		return current_user_can( '' !== $cap ? $cap : 'manage_options' );
	}

	private static function missing(): WP_Error {
		return new WP_Error( 'mdw_dmcp_no_scf', 'Secure Custom Fields (or ACF) is not active on this site.', array( 'status' => 501 ) );
	}

	private static function version(): string {
		return (string) acf_get_setting( 'version' );
	}

	/**
	 * One definition by key, exported the way SCF's Tools screen exports it.
	 *
	 * @return array<string,mixed>|null
	 */
	private static function export_one( string $key ): ?array {
		$kind = self::kind_of( $key );
		if ( null === $kind ) {
			return null;
		}
		$post = acf_get_internal_post_type( $key, $kind );
		if ( ! is_array( $post ) || empty( $post['key'] ) ) {
			return null;
		}
		if ( 'acf-field-group' === $kind ) {
			$post['fields'] = acf_get_fields( $post );
		}
		return acf_prepare_internal_post_type_for_export( $post, $kind );
	}

	private static function kind_of( string $key ): ?string {
		foreach ( self::KINDS as $kind => $prefix ) {
			if ( 0 === strpos( $key, $prefix ) ) {
				return $kind;
			}
		}
		return null;
	}

	/**
	 * Field groups (with their fields), post types and taxonomies.
	 *
	 * @return array<string,mixed>|WP_Error
	 */
	public static function list_definitions() {
		if ( ! self::available() ) {
			return self::missing();
		}
		$groups = array();
		foreach ( acf_get_field_groups() as $g ) {
			$groups[] = array(
				'key'      => $g['key'],
				'title'    => $g['title'],
				'active'   => (bool) $g['active'],
				'location' => $g['location'] ?? array(),
				'local'    => ! empty( $g['local'] ) ? (string) $g['local'] : null,
				'fields'   => array_map( array( self::class, 'field_summary' ), (array) acf_get_fields( $g ) ),
			);
		}
		$types = array();
		foreach ( acf_get_internal_post_type_posts( 'acf-post-type' ) as $p ) {
			$types[] = array(
				'key'       => $p['key'],
				'post_type' => $p['post_type'] ?? '',
				'title'     => $p['title'] ?? '',
				'active'    => (bool) ( $p['active'] ?? true ),
			);
		}
		$taxes = array();
		foreach ( acf_get_internal_post_type_posts( 'acf-taxonomy' ) as $t ) {
			$taxes[] = array(
				'key'         => $t['key'],
				'taxonomy'    => $t['taxonomy'] ?? '',
				'title'       => $t['title'] ?? '',
				'object_type' => $t['object_type'] ?? array(),
				'active'      => (bool) ( $t['active'] ?? true ),
			);
		}
		return array(
			'version'     => self::version(),
			'groups'      => $groups,
			'post_types'  => $types,
			'taxonomies'  => $taxes,
			'can_manage'  => self::can_manage(),
			'value_types' => self::SIMPLE_TYPES,
		);
	}

	/**
	 * @param array<string,mixed> $f SCF field.
	 * @return array<string,mixed>
	 */
	public static function field_summary( array $f ): array {
		$out = array(
			'key'   => $f['key'],
			'name'  => $f['name'],
			'label' => $f['label'],
			'type'  => $f['type'],
		);
		if ( ! empty( $f['required'] ) ) {
			$out['required'] = true;
		}
		if ( ! empty( $f['choices'] ) ) {
			$out['choices'] = $f['choices'];
		}
		if ( ! empty( $f['sub_fields'] ) ) {
			$out['sub_fields'] = array_map( array( self::class, 'field_summary' ), $f['sub_fields'] );
		}
		return $out;
	}

	/**
	 * Export definitions by key (all of them when $keys is empty).
	 *
	 * @param string[] $keys Keys (group_*, post_type_*, taxonomy_*).
	 * @return array<string,mixed>|WP_Error
	 */
	public static function export( array $keys ) {
		if ( ! self::available() ) {
			return self::missing();
		}
		if ( ! $keys ) {
			foreach ( array_keys( self::KINDS ) as $kind ) {
				foreach ( acf_get_internal_post_type_posts( $kind ) as $p ) {
					$keys[] = $p['key'];
				}
			}
		}
		$items   = array();
		$unknown = array();
		foreach ( $keys as $key ) {
			$item = self::export_one( (string) $key );
			if ( null === $item ) {
				$unknown[] = $key;
			} else {
				$items[] = $item;
			}
		}
		return array(
			'items'   => $items,
			'unknown' => $unknown,
		);
	}

	/**
	 * Check import items before anything is written.
	 *
	 * @param mixed $items Raw input.
	 * @return array<int,array<string,mixed>>|WP_Error
	 */
	private static function check_items( $items ) {
		if ( ! is_array( $items ) || ! $items || count( $items ) > self::MAX_ITEMS ) {
			return new WP_Error( 'mdw_dmcp_bad_fields', 'items must be a list of 1 to ' . self::MAX_ITEMS . ' definitions (the shape scf_fields export returns).', array( 'status' => 400 ) );
		}
		$seen = array();
		foreach ( array_values( $items ) as $i => $item ) {
			$key = is_array( $item ) ? (string) ( $item['key'] ?? '' ) : '';
			if ( null === self::kind_of( $key ) || ! preg_match( '/^[a-z_]+[A-Za-z0-9_]+$/', $key ) ) {
				return new WP_Error( 'mdw_dmcp_bad_fields', "Item #$i needs a key starting with group_, post_type_ or taxonomy_.", array( 'status' => 400 ) );
			}
			if ( isset( $seen[ $key ] ) ) {
				return new WP_Error( 'mdw_dmcp_bad_fields', "Key $key appears twice.", array( 'status' => 400 ) );
			}
			$seen[ $key ] = true;
			if ( '' === trim( (string) ( $item['title'] ?? '' ) ) ) {
				return new WP_Error( 'mdw_dmcp_bad_fields', "$key needs a title.", array( 'status' => 400 ) );
			}
			$kind = self::kind_of( $key );
			if ( 'acf-field-group' === $kind ) {
				$bad = self::check_fields( $item['fields'] ?? null, $key );
				if ( $bad ) {
					return $bad;
				}
			}
			if ( 'acf-post-type' === $kind && ! preg_match( '/^[a-z0-9_-]{1,20}$/', (string) ( $item['post_type'] ?? '' ) ) ) {
				return new WP_Error( 'mdw_dmcp_bad_fields', "$key needs post_type: 1 to 20 lowercase letters, digits, _ or -.", array( 'status' => 400 ) );
			}
			if ( 'acf-taxonomy' === $kind && ! preg_match( '/^[a-z0-9_-]{1,32}$/', (string) ( $item['taxonomy'] ?? '' ) ) ) {
				return new WP_Error( 'mdw_dmcp_bad_fields', "$key needs taxonomy: 1 to 32 lowercase letters, digits, _ or -.", array( 'status' => 400 ) );
			}
		}
		return array_values( $items );
	}

	/**
	 * @param mixed $fields Field list.
	 */
	private static function check_fields( $fields, string $where ): ?WP_Error {
		if ( ! is_array( $fields ) ) {
			return new WP_Error( 'mdw_dmcp_bad_fields', "$where needs a fields list (it may be empty).", array( 'status' => 400 ) );
		}
		foreach ( $fields as $f ) {
			if ( ! is_array( $f ) || 0 !== strpos( (string) ( $f['key'] ?? '' ), 'field_' ) || '' === (string) ( $f['type'] ?? '' ) ) {
				return new WP_Error( 'mdw_dmcp_bad_fields', "Every field in $where needs a key starting with field_ and a type.", array( 'status' => 400 ) );
			}
			if ( isset( $f['sub_fields'] ) ) {
				$bad = self::check_fields( $f['sub_fields'], (string) $f['key'] );
				if ( $bad ) {
					return $bad;
				}
			}
		}
		return null;
	}

	/**
	 * Import definitions. With $dry_run, only report what would be created or
	 * updated. Otherwise snapshot the current versions of every touched key
	 * first, so a restore puts them back (and removes what was created).
	 *
	 * @param mixed $items Definitions as export returns them.
	 * @return array<string,mixed>|WP_Error
	 */
	public static function import( $items, bool $dry_run, string $reason ) {
		if ( ! self::available() ) {
			return self::missing();
		}
		$items = self::check_items( $items );
		if ( is_wp_error( $items ) ) {
			return $items;
		}
		$plan     = array();
		$previous = array();
		$created  = array();
		foreach ( $items as $item ) {
			$key  = (string) $item['key'];
			$prev = self::export_one( $key );
			if ( null === $prev ) {
				$created[] = $key;
			} else {
				$previous[] = $prev;
			}
			$plan[] = array(
				'key'    => $key,
				'kind'   => self::kind_of( $key ),
				'title'  => (string) $item['title'],
				'action' => null === $prev ? 'create' : ( self::same( $prev, $item ) ? 'unchanged' : 'update' ),
			);
		}
		if ( $dry_run ) {
			return array(
				'dry_run' => true,
				'plan'    => $plan,
			);
		}
		$snapshot_id = Snapshots::create_site(
			'fields',
			array(
				'previous' => $previous,
				'created'  => $created,
			),
			'scf: ' . $reason
		);
		if ( is_wp_error( $snapshot_id ) ) {
			return $snapshot_id;
		}
		$ids = self::write( $items );
		return array(
			'plan'        => $plan,
			'ids'         => $ids,
			'snapshot_id' => $snapshot_id,
			'undo'        => "divi_snapshots id=0 restore=$snapshot_id",
		);
	}

	/**
	 * @param array<string,mixed> $a Exported definition.
	 * @param array<string,mixed> $b Incoming definition.
	 */
	private static function same( array $a, array $b ): bool {
		unset( $a['modified'], $b['modified'], $a['ID'], $b['ID'] );
		return wp_json_encode( $a ) === wp_json_encode( $b );
	}

	/**
	 * Import like SCF's Tools → Import: update in place when the key exists.
	 *
	 * @param array<int,array<string,mixed>> $items Checked items.
	 * @return array<string,int>
	 */
	private static function write( array $items ): array {
		$ids = array();
		foreach ( $items as $item ) {
			$kind = (string) self::kind_of( (string) $item['key'] );
			unset( $item['ID'] );
			$post = acf_get_internal_post_type_post( $item['key'], $kind );
			if ( $post ) {
				$item['ID'] = $post->ID;
			}
			$done                = acf_import_internal_post_type( $item, $kind );
			$ids[ $item['key'] ] = (int) ( $done['ID'] ?? 0 );
		}
		return $ids;
	}

	/**
	 * Put a fields snapshot back: re-import what was replaced, trash what the
	 * snapshotted import created. Snapshots the current state first.
	 *
	 * @param array<string,mixed> $state Snapshot meta.
	 * @return array<string,mixed>|WP_Error
	 */
	public static function restore( array $state ) {
		if ( ! self::available() ) {
			return self::missing();
		}
		$previous = is_array( $state['previous'] ?? null ) ? $state['previous'] : array();
		$created  = is_array( $state['created'] ?? null ) ? $state['created'] : array();
		$now      = array();
		foreach ( array_merge( array_column( $previous, 'key' ), $created ) as $key ) {
			$item = self::export_one( (string) $key );
			if ( $item ) {
				$now[] = $item;
			}
		}
		$undo = Snapshots::create_site(
			'fields',
			array(
				'previous' => $now,
				'created'  => array(),
			),
			'before scf restore'
		);
		if ( is_wp_error( $undo ) ) {
			return $undo;
		}
		self::write( $previous );
		$removed = array();
		foreach ( $created as $key ) {
			$kind = self::kind_of( (string) $key );
			$post = $kind ? acf_get_internal_post_type_post( $key, $kind ) : null;
			if ( $post && function_exists( 'acf_trash_internal_post_type' ) ) {
				acf_trash_internal_post_type( $post->ID, $kind );
				$removed[] = $key;
			}
		}
		return array(
			'kind'        => 'fields',
			'restored'    => array_column( $previous, 'key' ),
			'trashed'     => $removed,
			'snapshot_id' => $undo,
		);
	}

	/**
	 * Field groups that apply to a post, and its top-level fields.
	 *
	 * @return array<string,array<string,mixed>> Field name => field.
	 */
	private static function fields_for( int $post_id ): array {
		$post   = get_post( $post_id );
		$fields = array();
		if ( ! $post ) {
			return $fields;
		}
		foreach ( acf_get_field_groups(
			array(
				'post_id'   => $post_id,
				'post_type' => $post->post_type,
			)
		) as $group ) {
			foreach ( (array) acf_get_fields( $group ) as $f ) {
				if ( '' !== (string) $f['name'] ) {
					$fields[ $f['name'] ] = $f;
				}
			}
		}
		return $fields;
	}

	/**
	 * Raw stored values (what SCF saved, before formatting) for a post's fields.
	 *
	 * @param array<string,array<string,mixed>> $fields Fields by name.
	 * @return array<string,mixed>
	 */
	private static function raw_values( int $post_id, array $fields ): array {
		$out = array();
		foreach ( $fields as $name => $f ) {
			$out[ $name ] = metadata_exists( 'post', $post_id, $name ) ? get_post_meta( $post_id, $name, true ) : null;
		}
		return $out;
	}

	/** @param array<string,mixed> $values Raw values. */
	private static function checksum( array $values ): string {
		ksort( $values );
		return hash( 'sha256', (string) wp_json_encode( $values ) );
	}

	/**
	 * A post's applicable fields with their raw values and a checksum for set.
	 *
	 * @return array<string,mixed>|WP_Error
	 */
	public static function values( int $post_id ) {
		if ( ! self::available() ) {
			return self::missing();
		}
		$fields = self::fields_for( $post_id );
		$values = self::raw_values( $post_id, $fields );
		$list   = array();
		foreach ( $fields as $name => $f ) {
			$list[] = self::field_summary( $f ) + array(
				'value'    => $values[ $name ],
				'writable' => in_array( $f['type'], self::SIMPLE_TYPES, true ),
			);
		}
		return array(
			'id'       => $post_id,
			'fields'   => $list,
			'checksum' => self::checksum( $values ),
		);
	}

	/**
	 * Set field values by field name. Checksum-guarded against the values()
	 * read, validated by SCF, snapshotted (undo with divi_snapshots) and read
	 * back.
	 *
	 * @param mixed $values Field name => value.
	 * @return array<string,mixed>|WP_Error
	 */
	public static function set_values( int $post_id, $values, string $expected, string $reason ) {
		if ( ! self::available() ) {
			return self::missing();
		}
		if ( ! is_array( $values ) || ! $values ) {
			return new WP_Error( 'mdw_dmcp_bad_fields', 'values must be an object of field name => value.', array( 'status' => 400 ) );
		}
		$fields = self::fields_for( $post_id );
		foreach ( $values as $name => $value ) {
			$f = $fields[ $name ] ?? null;
			if ( ! $f ) {
				return new WP_Error( 'mdw_dmcp_bad_fields', "No field named $name applies to post $post_id. Available: " . implode( ', ', array_keys( $fields ) ), array( 'status' => 400 ) );
			}
			if ( ! in_array( $f['type'], self::SIMPLE_TYPES, true ) ) {
				return new WP_Error( 'mdw_dmcp_bad_fields', "$name is a {$f['type']} field; only single-value field types can be set here (" . implode( ', ', self::SIMPLE_TYPES ) . ').', array( 'status' => 400 ) );
			}
			// SCF's own editor checks edit_post; protected (underscore) keys stay off limits.
			if ( ! current_user_can( 'edit_post', $post_id ) || is_protected_meta( (string) $name, 'post' ) ) {
				return new WP_Error( 'mdw_dmcp_forbidden', "You cannot edit the $name field on this post.", array( 'status' => 403 ) );
			}
			$valid = acf_validate_value( $value, $f, 'acf[' . $f['key'] . ']' );
			if ( true !== $valid ) {
				$message = is_string( $valid ) && '' !== $valid ? $valid : 'SCF rejected the value';
				return new WP_Error( 'mdw_dmcp_invalid_field', "$name: $message.", array( 'status' => 422 ) );
			}
		}
		$current = self::raw_values( $post_id, $fields );
		if ( ! hash_equals( self::checksum( $current ), $expected ) ) {
			return new WP_Error(
				'mdw_dmcp_conflict',
				'The field values changed since they were read. Re-read with action=values and retry.',
				array(
					'status'   => 409,
					'checksum' => self::checksum( $current ),
				)
			);
		}
		$keys = array();
		foreach ( array_keys( $values ) as $name ) {
			$keys[] = $name;
			$keys[] = '_' . $name;
		}
		$snapshot_id = Snapshots::create_meta( $post_id, $keys, 'scf: ' . $reason );
		if ( is_wp_error( $snapshot_id ) ) {
			return $snapshot_id;
		}
		foreach ( $values as $name => $value ) {
			update_field( $fields[ $name ]['key'], is_string( $value ) ? wp_slash( $value ) : $value, $post_id );
		}
		$after = self::raw_values( $post_id, $fields );
		$off   = array();
		foreach ( array_keys( $values ) as $name ) {
			if ( get_post_meta( $post_id, '_' . $name, true ) !== $fields[ $name ]['key'] ) {
				$off[] = $name;
			}
		}
		clean_post_cache( $post_id );
		return array(
			'id'          => $post_id,
			'set'         => array_keys( $values ),
			'stored'      => array_intersect_key( $after, $values ),
			'unverified'  => $off,
			'checksum'    => self::checksum( $after ),
			'snapshot_id' => $snapshot_id,
			'undo'        => "divi_snapshots id=$post_id restore=$snapshot_id",
		);
	}
}
