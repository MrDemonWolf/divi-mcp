<?php
/**
 * Compact module catalog for validation, from Divi's own registry
 * (ModuleRegistration::get_all_core_modules_metadata), plus every registered
 * block type so third-party Divi modules are recognised.
 *
 * @package MrDemonWolf\DiviMcp
 * @copyright 2026 MrDemonWolf, Inc.
 * @license   GPL-3.0-or-later
 */

namespace MrDemonWolf\DiviMcp;

defined( 'ABSPATH' ) || exit;

final class Schema {

	public static function catalog(): array {
		$registration = '\ET\Builder\Packages\ModuleLibrary\ModuleRegistration';
		$modules      = array();

		if ( method_exists( $registration, 'get_all_core_modules_metadata' ) ) {
			foreach ( $registration::get_all_core_modules_metadata() as $meta ) {
				if ( empty( $meta['name'] ) ) {
					continue;
				}
				$children = array_merge(
					(array) ( $meta['childrenName'] ?? array() ),
					empty( $meta['childModuleName'] ) ? array() : array( $meta['childModuleName'] )
				);
				// Per attribute group: its setting keys, and for "decoration" the
				// style keys under it (Divi's "advanced" lists are incomplete, so
				// they are not sent and not checked).
				$settings = array();
				foreach ( (array) ( $meta['attributes'] ?? array() ) as $group => $def ) {
					$keys = array();
					foreach ( (array) ( $def['settings'] ?? array() ) as $key => $sub ) {
						$keys[ $key ] = 'decoration' === $key && is_array( $sub ) ? array_keys( $sub ) : null;
					}
					$settings[ $group ] = (object) $keys;
				}
				$modules[ $meta['name'] ] = array(
					'category' => (string) ( $meta['category'] ?? 'module' ),
					'children' => array_values( array_unique( array_filter( array_map( 'strval', $children ) ) ) ),
					'attrs'    => array_keys( (array) ( $meta['attributes'] ?? array() ) ),
					'settings' => (object) $settings,
				);
			}
		}

		$registered = array();
		if ( class_exists( '\WP_Block_Type_Registry' ) ) {
			$registered = array_keys( \WP_Block_Type_Registry::get_instance()->get_all_registered() );
		}

		return array(
			'divi'       => Divi::version(),
			'modules'    => $modules,
			'registered' => $registered,
		);
	}
}
