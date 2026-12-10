<?php
/**
 * Divi Library: list items and save new ones.
 *
 * Library items are et_pb_layout posts tagged with Divi's own taxonomies
 * (layout_type, scope, module_width, layout_category). Saving mirrors
 * et_pb_submit_layout(), which Divi only loads inside the builder. A global
 * item is used on a page through a divi/global-layout reference block, so
 * editing the item updates every page that references it.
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
 * Divi Library helpers.
 */
final class Library {

	const POST_TYPE = 'et_pb_layout';
	const TYPES     = array( 'layout', 'section', 'row', 'module' );
	const SCOPES    = array( 'global', 'non_global' );

	/** Divi registers the library post type and taxonomies. */
	public static function available(): bool {
		return post_type_exists( self::POST_TYPE ) && taxonomy_exists( 'layout_type' ) && taxonomy_exists( 'scope' );
	}

	/**
	 * First term slug of a taxonomy on a post.
	 *
	 * @param int    $id       Post id.
	 * @param string $taxonomy Taxonomy.
	 */
	private static function term( int $id, string $taxonomy ): string {
		$terms = get_the_terms( $id, $taxonomy );
		return is_array( $terms ) && $terms ? (string) $terms[0]->slug : '';
	}

	/**
	 * One library item as returned to the server.
	 *
	 * @param \WP_Post $p Library post.
	 * @return array<string, mixed>
	 */
	public static function item( \WP_Post $p ): array {
		$cats = get_the_terms( $p->ID, 'layout_category' );
		return array(
			'id'         => $p->ID,
			'title'      => html_entity_decode( get_the_title( $p ), ENT_QUOTES ),
			'type'       => self::term( $p->ID, 'layout_type' ),
			'global'     => 'global' === self::term( $p->ID, 'scope' ),
			'width'      => self::term( $p->ID, 'module_width' ),
			'categories' => is_array( $cats ) ? array_values( wp_list_pluck( $cats, 'name' ) ) : array(),
			'modified'   => mysql_to_rfc3339( $p->post_modified_gmt ),
			'bytes'      => strlen( $p->post_content ),
			'divi5'      => Divi::is_divi5_post( $p->ID ),
		);
	}

	/**
	 * List library items.
	 *
	 * @param string $type   layout, section, row, module or '' for all.
	 * @param string $scope  global, non_global or ''.
	 * @param string $search Title search.
	 * @return array<int, array<string, mixed>>
	 */
	public static function list_items( string $type, string $scope, string $search ): array {
		$tax = array();
		if ( in_array( $type, self::TYPES, true ) ) {
			$tax[] = array(
				'taxonomy' => 'layout_type',
				'field'    => 'slug',
				'terms'    => $type,
			);
		}
		if ( in_array( $scope, self::SCOPES, true ) ) {
			$tax[] = array(
				'taxonomy' => 'scope',
				'field'    => 'slug',
				'terms'    => $scope,
			);
		}
		$args = array(
			'post_type'      => self::POST_TYPE,
			'post_status'    => 'publish',
			'posts_per_page' => 100,
			'orderby'        => 'modified',
			's'              => $search,
		);
		if ( $tax ) {
			$args['tax_query'] = $tax; // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query -- the library is small and Divi filters it the same way.
		}
		$posts = get_posts( $args );
		return array_map( array( self::class, 'item' ), $posts );
	}

	/**
	 * Tag a freshly created library post the way Divi does.
	 *
	 * @param int      $id         Library post id.
	 * @param string   $type       layout, section, row or module.
	 * @param string   $scope      global or non_global.
	 * @param string   $width      regular or fullwidth.
	 * @param string   $module     Module name for module items, e.g. divi/text.
	 * @param string[] $categories Category names (created when missing).
	 * @return true|WP_Error
	 */
	public static function tag( int $id, string $type, string $scope, string $width, string $module, array $categories ) {
		if ( ! in_array( $type, self::TYPES, true ) || ! in_array( $scope, self::SCOPES, true ) ) {
			return new WP_Error( 'mdw_dmcp_bad_library', 'type is layout, section, row or module; scope is global or non_global.', array( 'status' => 400 ) );
		}
		$width = 'fullwidth' === $width ? 'fullwidth' : 'regular';
		update_post_meta( $id, '_et_pb_built_for_post_type', 'page' );
		update_post_meta( $id, '_et_pb_template_type', $type );
		update_post_meta( $id, '_et_pb_use_divi_5', 'on' );
		if ( 'module' === $type && '' !== $module ) {
			update_post_meta( $id, '_et_pb_module_type', sanitize_text_field( $module ) );
			if ( 'global' === $scope ) {
				update_post_meta( $id, '_et_pb_excluded_global_options', wp_json_encode( array() ) );
			}
		}
		$cat_ids = array();
		foreach ( $categories as $name ) {
			$name = sanitize_text_field( (string) $name );
			if ( '' === $name ) {
				continue;
			}
			$found = term_exists( $name, 'layout_category' );
			if ( ! $found ) {
				$found = wp_insert_term( $name, 'layout_category' );
			}
			if ( is_array( $found ) ) {
				$cat_ids[] = (int) $found['term_id'];
			}
		}
		foreach (
			array(
				'scope'           => $scope,
				'layout_type'     => $type,
				'module_width'    => $width,
				'layout_category' => $cat_ids,
			) as $taxonomy => $terms
		) {
			$set = wp_set_object_terms( $id, $terms, $taxonomy );
			if ( is_wp_error( $set ) ) {
				return $set;
			}
		}
		if ( taxonomy_exists( 'layout_location' ) ) {
			wp_set_object_terms( $id, 'local', 'layout_location' );
		}
		return true;
	}
}
