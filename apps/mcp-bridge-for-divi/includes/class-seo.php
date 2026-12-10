<?php
/**
 * SEO fields for one post, mapped onto whichever SEO plugin is active.
 * Providers are detected by what is loaded, not by pinned versions.
 *
 * Normalized fields: title, description, focus_keyword, canonical, noindex.
 *
 * @package MrDemonWolf\DiviMcp
 * @copyright 2026 MrDemonWolf, Inc.
 * @license   GPL-3.0-or-later
 */

namespace MrDemonWolf\DiviMcp;

use WP_Error;

defined( 'ABSPATH' ) || exit;

final class Seo {

	public const FIELDS = array( 'title', 'description', 'focus_keyword', 'canonical', 'noindex' );

	/** provider => [ label, field => meta key ] */
	private static function providers(): array {
		return array(
			'rank-math' => array(
				'label' => 'Rank Math',
				'on'    => defined( 'RANK_MATH_VERSION' ) || class_exists( '\RankMath' ),
				'keys'  => array(
					'title'         => 'rank_math_title',
					'description'   => 'rank_math_description',
					'focus_keyword' => 'rank_math_focus_keyword',
					'canonical'     => 'rank_math_canonical_url',
					'noindex'       => 'rank_math_robots',
				),
			),
			'yoast'     => array(
				'label' => 'Yoast SEO',
				'on'    => defined( 'WPSEO_VERSION' ),
				'keys'  => array(
					'title'         => '_yoast_wpseo_title',
					'description'   => '_yoast_wpseo_metadesc',
					'focus_keyword' => '_yoast_wpseo_focuskw',
					'canonical'     => '_yoast_wpseo_canonical',
					'noindex'       => '_yoast_wpseo_meta-robots-noindex',
				),
			),
			'tsf'       => array(
				'label' => 'The SEO Framework',
				'on'    => defined( 'THE_SEO_FRAMEWORK_VERSION' ),
				'keys'  => array(
					'title'         => '_genesis_title',
					'description'   => '_genesis_description',
					'focus_keyword' => null,
					'canonical'     => '_genesis_canonical_uri',
					'noindex'       => '_genesis_noindex',
				),
			),
			'seopress'  => array(
				'label' => 'SEOPress',
				'on'    => defined( 'SEOPRESS_VERSION' ),
				'keys'  => array(
					'title'         => '_seopress_titles_title',
					'description'   => '_seopress_titles_desc',
					'focus_keyword' => '_seopress_analysis_target_kw',
					'canonical'     => '_seopress_robots_canonical',
					'noindex'       => '_seopress_robots_index',
				),
			),
		);
	}

	/** @return array{id:string,label:string,keys:array}|null */
	public static function provider(): ?array {
		foreach ( self::providers() as $id => $p ) {
			if ( $p['on'] ) {
				return array(
					'id'    => $id,
					'label' => $p['label'],
					'keys'  => $p['keys'],
				);
			}
		}
		return null;
	}

	public static function meta_keys(): array {
		$p = self::provider();
		return $p ? array_values( array_filter( $p['keys'] ) ) : array();
	}

	public static function get( int $post_id ): array {
		$p = self::provider();
		if ( ! $p ) {
			return array(
				'provider' => null,
				'fields'   => (object) array(),
			);
		}
		$fields = array();
		foreach ( $p['keys'] as $field => $key ) {
			if ( null === $key ) {
				continue;
			}
			$raw = get_post_meta( $post_id, $key, true );
			if ( 'noindex' === $field ) {
				$fields['noindex'] = self::read_noindex( $p['id'], $raw );
			} else {
				$fields[ $field ] = (string) $raw;
			}
		}
		return array(
			'provider'    => $p['id'],
			'label'       => $p['label'],
			'fields'      => $fields,
			'unsupported' => array_keys( array_filter( $p['keys'], 'is_null' ) ),
		);
	}

	/**
	 * Write the given fields ("" clears one). Snapshots the previous raw meta
	 * first so divi_snapshots can restore it.
	 *
	 * @return array|WP_Error
	 */
	public static function set( int $post_id, array $fields, string $reason ) {
		$p = self::provider();
		if ( ! $p ) {
			return new WP_Error( 'mdw_dmcp_no_seo_plugin', 'No supported SEO plugin is active (Rank Math, Yoast SEO, The SEO Framework or SEOPress).', array( 'status' => 409 ) );
		}
		$unknown = array_diff( array_keys( $fields ), self::FIELDS );
		if ( $unknown ) {
			return new WP_Error( 'mdw_dmcp_bad_seo_field', 'Unknown SEO field(s): ' . implode( ', ', $unknown ), array( 'status' => 400 ) );
		}
		foreach ( array_keys( $fields ) as $field ) {
			if ( null === $p['keys'][ $field ] ) {
				return new WP_Error( 'mdw_dmcp_seo_unsupported', "{$p['label']} has no {$field} field.", array( 'status' => 400 ) );
			}
		}
		// canonical and noindex can pull a page out of search or point it elsewhere;
		// SEO plugins reserve them for trusted roles, so do the same.
		if ( ( isset( $fields['canonical'] ) || isset( $fields['noindex'] ) ) && ! self::can_edit_advanced( $p['id'] ) ) {
			return new WP_Error( 'mdw_dmcp_seo_forbidden', 'Changing canonical or noindex needs the SEO plugin\'s advanced-settings permission (or the right to edit others\' posts).', array( 'status' => 403 ) );
		}
		if ( isset( $fields['canonical'] ) && '' !== (string) $fields['canonical'] ) {
			$clean = esc_url_raw( (string) $fields['canonical'], array( 'http', 'https' ) );
			if ( '' === $clean ) {
				return new WP_Error( 'mdw_dmcp_bad_canonical', 'canonical must be an http(s) URL.', array( 'status' => 400 ) );
			}
		}

		$snapshot_id = Snapshots::create_meta( $post_id, self::meta_keys(), 'seo: ' . $reason );
		if ( is_wp_error( $snapshot_id ) ) {
			return $snapshot_id;
		}

		foreach ( $fields as $field => $value ) {
			$key = $p['keys'][ $field ];
			if ( 'noindex' === $field ) {
				self::write_noindex( $p['id'], $post_id, $key, (bool) $value );
				continue;
			}
			$value = 'canonical' === $field ? esc_url_raw( (string) $value, array( 'http', 'https' ) ) : sanitize_text_field( (string) $value );
			'' === $value ? delete_post_meta( $post_id, $key ) : update_post_meta( $post_id, $key, $value );
		}

		self::after_write( $p['id'], $post_id );
		return self::get( $post_id ) + array( 'snapshot_id' => $snapshot_id );
	}

	public static function can_edit_advanced( string $provider ): bool {
		$caps = array(
			'yoast'     => 'wpseo_edit_advanced_metadata',
			'rank-math' => 'rank_math_onpage_advanced',
		);
		return current_user_can( 'edit_others_posts' ) || ( isset( $caps[ $provider ] ) && current_user_can( $caps[ $provider ] ) );
	}

	/** @param mixed $raw Stored meta value. */
	private static function read_noindex( string $provider, $raw ): bool {
		switch ( $provider ) {
			case 'rank-math':
				return is_array( $raw ) && in_array( 'noindex', $raw, true );
			case 'yoast':
				return '1' === (string) $raw;
			case 'tsf':
				return '1' === (string) $raw;
			case 'seopress':
				return 'yes' === (string) $raw;
		}
		return false;
	}

	private static function write_noindex( string $provider, int $post_id, string $key, bool $noindex ): void {
		switch ( $provider ) {
			case 'rank-math':
				$robots = get_post_meta( $post_id, $key, true );
				$robots = is_array( $robots ) ? array_values( array_diff( $robots, array( 'index', 'noindex' ) ) ) : array();
				array_unshift( $robots, $noindex ? 'noindex' : 'index' );
				update_post_meta( $post_id, $key, $robots );
				return;
			case 'seopress':
				$noindex ? update_post_meta( $post_id, $key, 'yes' ) : delete_post_meta( $post_id, $key );
				return;
			default: // yoast, tsf
				$noindex ? update_post_meta( $post_id, $key, '1' ) : delete_post_meta( $post_id, $key );
		}
	}

	/** Yoast serves from its indexables table; rebuild so reads and the front end agree. */
	private static function after_write( string $provider, int $post_id ): void {
		if ( 'yoast' === $provider && function_exists( 'YoastSEO' ) ) {
			try {
				$repo = YoastSEO()->classes->get( '\Yoast\WP\SEO\Builders\Indexable_Builder' );
				if ( $repo && method_exists( $repo, 'build_for_id_and_type' ) ) {
					$repo->build_for_id_and_type( $post_id, 'post' );
				}
			} catch ( \Throwable $e ) { // phpcs:ignore Generic.CodeAnalysis.EmptyStatement.DetectedCatch
				// Yoast rebuilds on its own schedule if this internal API moves.
			}
		}
		clean_post_cache( $post_id );
		if ( function_exists( 'et_core_clear_wp_cache' ) ) {
			et_core_clear_wp_cache( $post_id );
		}
	}
}
