<?php
/**
 * Native WordPress updates from GitHub Releases.
 *
 * WordPress 5.8+ asks the host named in a plugin's "Update URI" header for
 * update data through the update_plugins_{host} filter. This class answers
 * for github.com, so new releases show up on the normal Plugins screen and
 * install with one click. Nothing runs for any other plugin.
 *
 * @package   MrDemonWolf\DiviMcp
 * @author    MrDemonWolf, Inc.
 * @copyright 2026 MrDemonWolf, Inc.
 * @license   GPL-3.0-or-later
 */

namespace MrDemonWolf\DiviMcp;

defined( 'ABSPATH' ) || exit;

/**
 * GitHub Releases update provider.
 */
final class Updater {

	const UPDATE_URI = 'https://github.com/MrDemonWolf/mcp-for-divi';
	const API_URL    = 'https://api.github.com/repos/MrDemonWolf/mcp-for-divi/releases/latest';
	const CACHE_KEY  = 'mdw_dmcp_github_release';
	const SLUG       = 'mcp-bridge-for-divi';

	/**
	 * Register the Update URI provider.
	 */
	public static function register(): void {
		add_filter( 'update_plugins_github.com', array( self::class, 'filter_update' ), 10, 3 );
	}

	/**
	 * Supply update data for this plugin only.
	 *
	 * @param array<string, mixed>|false $update      Existing update data.
	 * @param array<string, mixed>       $plugin_data Plugin headers.
	 * @param string                     $plugin_file Plugin basename.
	 * @return array<string, mixed>|false
	 */
	public static function filter_update( $update, $plugin_data, $plugin_file ) {
		if ( plugin_basename( FILE ) !== $plugin_file || self::UPDATE_URI !== ( $plugin_data['UpdateURI'] ?? '' ) ) {
			return $update;
		}
		$latest = self::latest_release();
		if ( null === $latest || ! version_compare( $latest['version'], VERSION, '>' ) ) {
			return $update;
		}
		return array(
			'slug'         => self::SLUG,
			'version'      => $latest['version'],
			'url'          => $latest['url'],
			'package'      => $latest['package'],
			'requires_php' => '8.0',
			'autoupdate'   => false,
		);
	}

	/**
	 * Pick the trusted fields out of a GitHub release response.
	 *
	 * Only a release asset named mcp-bridge-for-divi-<version>.zip served
	 * from https://github.com is accepted, so a stray asset or a redirect
	 * to another host never becomes an install package.
	 *
	 * @param array<string, mixed> $release GitHub release response.
	 * @return array{version: string, url: string, package: string}|null
	 */
	public static function parse_release( array $release ): ?array {
		$tag     = is_string( $release['tag_name'] ?? null ) ? $release['tag_name'] : '';
		$version = ltrim( $tag, 'v' );
		$assets  = $release['assets'] ?? null;
		if ( ! preg_match( '/^\d+\.\d+\.\d+$/', $version ) || ! empty( $release['draft'] ) || ! empty( $release['prerelease'] ) || ! is_array( $assets ) ) {
			return null;
		}
		$expected = self::SLUG . '-' . $version . '.zip';
		foreach ( $assets as $asset ) {
			if ( ! is_array( $asset ) || ( $asset['name'] ?? '' ) !== $expected ) {
				continue;
			}
			$package = is_string( $asset['browser_download_url'] ?? null ) ? $asset['browser_download_url'] : '';
			$parts   = wp_parse_url( $package );
			// Only this repository's own release assets.
			if ( ! is_array( $parts ) || 'https' !== ( $parts['scheme'] ?? '' ) || 'github.com' !== ( $parts['host'] ?? '' )
				|| ! str_starts_with( $parts['path'] ?? '', '/MrDemonWolf/mcp-for-divi/releases/download/' ) ) {
				return null;
			}
			return array(
				'version' => $version,
				'url'     => self::UPDATE_URI . '/releases/tag/' . rawurlencode( $tag ),
				'package' => $package,
			);
		}
		return null;
	}

	/**
	 * Fetch the latest release, cached for 12 hours (1 hour after a failure).
	 *
	 * @return array{version: string, url: string, package: string}|null
	 */
	private static function latest_release(): ?array {
		$cached = get_site_transient( self::CACHE_KEY );
		if ( is_array( $cached ) ) {
			return isset( $cached['version'], $cached['url'], $cached['package'] ) ? $cached : null;
		}
		$response = wp_remote_get(
			self::API_URL,
			array(
				'headers' => array(
					'Accept'     => 'application/vnd.github+json',
					'User-Agent' => 'MCP-Bridge-for-Divi/' . VERSION,
				),
				'timeout' => 5,
			)
		);
		$parsed   = null;
		if ( ! is_wp_error( $response ) && 200 === wp_remote_retrieve_response_code( $response ) ) {
			$release = json_decode( wp_remote_retrieve_body( $response ), true, 32 );
			if ( is_array( $release ) ) {
				$parsed = self::parse_release( $release );
			}
		}
		set_site_transient( self::CACHE_KEY, $parsed ?? array(), null === $parsed ? HOUR_IN_SECONDS : 12 * HOUR_IN_SECONDS );
		return $parsed;
	}
}
