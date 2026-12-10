<?php
/**
 * Leave nothing behind: snapshots, their meta, write-lock rows and the prune
 * schedule. Page content and Divi's own post meta stay, because they belong
 * to the site. Application Passwords are the user's to revoke (Users → Profile).
 *
 * @package MrDemonWolf\DiviMcp
 * @copyright 2026 MrDemonWolf, Inc.
 * @license   GPL-3.0-or-later
 */

defined( 'WP_UNINSTALL_PLUGIN' ) || exit;

/**
 * Runs once on uninstall. Wrapped in a function so nothing leaks into globals.
 */
function mdw_dmcp_uninstall(): void {
	global $wpdb;

	wp_clear_scheduled_hook( 'mdw_dmcp_prune_snapshots' );

	// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- one-time cleanup of a private post type.
	$snapshot_ids = $wpdb->get_col( $wpdb->prepare( "SELECT ID FROM {$wpdb->posts} WHERE post_type = %s", 'mdw_dmcp_snapshot' ) );
	foreach ( $snapshot_ids as $snapshot_id ) {
		wp_delete_post( (int) $snapshot_id, true );
	}

	// Write locks on SQLite sites (WordPress Studio) are short-lived options.
	// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- one-time cleanup by name prefix.
	$wpdb->query( $wpdb->prepare( "DELETE FROM {$wpdb->options} WHERE option_name LIKE %s", $wpdb->esc_like( 'mdw_dmcp_lock_' ) . '%' ) );

	// Belt and braces: orphaned snapshot meta removed outside WordPress.
	foreach ( array( '_mdw_dmcp_content', '_mdw_dmcp_checksum', '_mdw_dmcp_meta', '_mdw_dmcp_kind' ) as $meta_key ) {
		delete_post_meta_by_key( $meta_key );
	}
}

if ( is_multisite() ) {
	foreach ( get_sites(
		array(
			'fields' => 'ids',
			'number' => 0,
		)
	) as $mdw_dmcp_site_id ) {
		switch_to_blog( (int) $mdw_dmcp_site_id );
		mdw_dmcp_uninstall();
		restore_current_blog();
	}
} else {
	mdw_dmcp_uninstall();
}

// Cached GitHub release lookup (network-wide transient).
delete_site_transient( 'mdw_dmcp_github_release' );
