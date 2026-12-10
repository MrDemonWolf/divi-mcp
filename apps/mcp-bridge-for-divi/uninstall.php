<?php
/**
 * Leave nothing behind: snapshots, their meta, and the prune schedule.
 * Page content and Divi's own post meta stay, because they belong to the site.
 * Application Passwords are the user's to revoke (Users → Profile).
 *
 * @package MrDemonWolf\DiviMcp
 */

defined( 'WP_UNINSTALL_PLUGIN' ) || exit;

global $wpdb;

wp_clear_scheduled_hook( 'mdw_dmcp_prune_snapshots' );

$ids = $wpdb->get_col( $wpdb->prepare( "SELECT ID FROM {$wpdb->posts} WHERE post_type = %s", 'mdw_dmcp_snapshot' ) );
foreach ( $ids as $id ) {
	wp_delete_post( (int) $id, true );
}

// Write locks on SQLite sites (WordPress Studio) are short-lived options.
$wpdb->query( $wpdb->prepare( "DELETE FROM {$wpdb->options} WHERE option_name LIKE %s", $wpdb->esc_like( 'mdw_dmcp_lock_' ) . '%' ) );

// Belt and braces: any orphaned meta from snapshots removed outside WordPress.
foreach ( array( '_mdw_dmcp_content', '_mdw_dmcp_checksum', '_mdw_dmcp_meta', '_mdw_dmcp_kind' ) as $key ) {
	delete_post_meta_by_key( $key );
}
