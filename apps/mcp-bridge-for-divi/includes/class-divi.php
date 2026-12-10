<?php
/**
 * Everything that touches Divi goes through here, using Divi's own APIs.
 *
 * @package   MrDemonWolf\DiviMcp
 * @copyright 2026 MrDemonWolf, Inc.
 * @license   GPL-3.0-or-later
 */

namespace MrDemonWolf\DiviMcp;

defined( 'ABSPATH' ) || exit;

final class Divi {

	public static function version(): ?string {
		if ( defined( 'ET_BUILDER_PRODUCT_VERSION' ) ) {
			return (string) ET_BUILDER_PRODUCT_VERSION;
		}
		$theme = wp_get_theme( get_template() );
		return 'Divi' === $theme->get( 'Name' ) ? (string) $theme->get( 'Version' ) : null;
	}

	public static function has_divi5(): bool {
		return class_exists( '\ET\Builder\Packages\GlobalData\GlobalData' );
	}

	public static function is_divi5_post( int $post_id ): bool {
		return 'on' === get_post_meta( $post_id, '_et_pb_use_divi_5', true );
	}

	/** Flag a post as Divi 5 builder content, keeping any existing layout choice. */
	public static function mark_divi5( int $post_id ): void {
		update_post_meta( $post_id, '_et_pb_use_builder', 'on' );
		update_post_meta( $post_id, '_et_pb_use_divi_5', 'on' );
		update_post_meta( $post_id, '_et_pb_built_for_post_type', get_post_type( $post_id ) );
		if ( '' === get_post_meta( $post_id, '_et_pb_page_layout', true ) ) {
			update_post_meta( $post_id, '_et_pb_page_layout', 'et_full_width_page' );
		}
	}

	/** Divi meta that a snapshot must carry so a restore is complete. */
	public static function meta_keys(): array {
		return array( '_et_pb_use_builder', '_et_pb_use_divi_5', '_et_pb_page_layout', '_et_pb_built_for_post_type' );
	}

	/**
	 * Clear Divi's generated CSS through its own API (keeps Visual Builder files),
	 * which also clears known page-cache plugins via et_core_clear_wp_cache().
	 */
	/** @param int|string $post_id A post ID, or 'all'. */
	public static function flush( $post_id = 'all' ): string {
		// Divi caches which modules, fonts and features a page uses; after a
		// programmatic edit a stale list leaves sliders and animations inert.
		if ( method_exists( '\ET_Core_PageResource', 'clear_post_meta_caches' ) ) {
			\ET_Core_PageResource::clear_post_meta_caches( is_numeric( $post_id ) ? array( (int) $post_id ) : 'all' );
		} elseif ( is_numeric( $post_id ) ) {
			delete_post_meta( (int) $post_id, '_divi_dynamic_assets_cached_modules' );
		} else {
			delete_post_meta_by_key( '_divi_dynamic_assets_cached_modules' );
		}
		if ( class_exists( '\ET_Core_PageResource' ) ) {
			\ET_Core_PageResource::remove_static_resources( $post_id, 'all', 'all' === $post_id, 'all', true );
			return 'divi';
		}
		if ( is_numeric( $post_id ) ) {
			clean_post_cache( (int) $post_id );
		}
		return 'wp';
	}

	/** Server-side render of a post's stored Divi content, the way the front end runs it. */
	public static function render( int $post_id ): string {
		$post = get_post( $post_id );
		if ( ! $post ) {
			return '';
		}
		$previous        = $GLOBALS['post'] ?? null;
		$GLOBALS['post'] = $post; // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited
		setup_postdata( $post );
		$renderer = '\ET\Builder\VisualBuilder\PluginCompat\Seo\SeoRenderedContent';
		// phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- WordPress core filter, used only when Divi's renderer is missing.
		$html            = class_exists( $renderer ) ? $renderer::render( $post->post_content, $post_id ) : apply_filters( 'the_content', $post->post_content );
		$GLOBALS['post'] = $previous; // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited
		wp_reset_postdata();
		return (string) $html;
	}

	public static function design(): array {
		$gd = '\ET\Builder\Packages\GlobalData\GlobalData';
		$gp = '\ET\Builder\Packages\GlobalData\GlobalPreset';
		return array(
			'colors'    => class_exists( $gd ) ? $gd::get_global_colors() : array(),
			'variables' => class_exists( $gd ) ? $gd::get_global_variables() : array(),
			'presets'   => class_exists( $gp ) ? $gp::get_data() : array(),
		);
	}
}
