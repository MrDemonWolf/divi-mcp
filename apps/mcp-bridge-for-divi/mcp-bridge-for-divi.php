<?php
/**
 * MCP Bridge for Divi — safe REST bridge for the divi-mcp server.
 *
 * @package    MrDemonWolf\DiviMcp
 * @author     MrDemonWolf, Inc.
 * @copyright  2026 MrDemonWolf, Inc.
 * @license    GPL-3.0-or-later
 *
 * @wordpress-plugin
 * Plugin Name:       MCP Bridge for Divi
 * Plugin URI:        https://github.com/MrDemonWolf/mcp-for-divi
 * Description:       Thin, safe REST bridge for the divi-mcp server: checksum-guarded writes, automatic snapshots, read-back verification and Divi's own cache flush.
 * Version:           0.5.0
 * Requires at least: 6.5
 * Requires PHP:      8.0
 * Author:            MrDemonWolf, Inc.
 * Author URI:        https://mrdemonwolf.com
 * License:           GPL-3.0-or-later
 * License URI:       https://www.gnu.org/licenses/gpl-3.0.html
 * Text Domain:       mcp-bridge-for-divi
 * Update URI:        https://github.com/MrDemonWolf/mcp-for-divi
 *
 * This program is free software: you can redistribute it and/or modify it
 * under the terms of the GNU General Public License as published by the Free
 * Software Foundation, either version 3 of the License, or (at your option)
 * any later version. See LICENSE in this folder.
 *
 * Divi is a registered trademark of Elegant Themes, Inc. This plugin is not
 * affiliated with or endorsed by Elegant Themes.
 */

namespace MrDemonWolf\DiviMcp;

defined( 'ABSPATH' ) || exit;

const VERSION = '0.5.0';
const REST_NS = 'mdw-divi-mcp/v1';
const FILE    = __FILE__;

require_once __DIR__ . '/includes/class-divi.php';
require_once __DIR__ . '/includes/class-snapshots.php';
require_once __DIR__ . '/includes/class-themebuilder.php';
require_once __DIR__ . '/includes/class-schema.php';
require_once __DIR__ . '/includes/class-seo.php';
require_once __DIR__ . '/includes/class-design.php';
require_once __DIR__ . '/includes/class-presets.php';
require_once __DIR__ . '/includes/class-library.php';
require_once __DIR__ . '/includes/class-fields.php';
require_once __DIR__ . '/includes/class-rest.php';
require_once __DIR__ . '/includes/class-json.php';
require_once __DIR__ . '/includes/class-block.php';
require_once __DIR__ . '/includes/class-blocks.php';
require_once __DIR__ . '/includes/class-tree.php';
require_once __DIR__ . '/includes/class-validator.php';
require_once __DIR__ . '/includes/class-tools.php';
require_once __DIR__ . '/includes/class-abilities.php';
require_once __DIR__ . '/includes/class-updater.php';

add_action( 'init', array( Snapshots::class, 'register_post_type' ) );
add_action( 'rest_api_init', array( Rest::class, 'register' ) );
// Remote MCP over HTTP; does nothing unless the MCP Adapter plugin is active.
Abilities::register();
Updater::register();
add_action( Snapshots::CRON_HOOK, array( Snapshots::class, 'prune' ) );

register_activation_hook(
	__FILE__,
	static function () {
		if ( ! wp_next_scheduled( Snapshots::CRON_HOOK ) ) {
			wp_schedule_event( time() + HOUR_IN_SECONDS, 'daily', Snapshots::CRON_HOOK );
		}
	}
);

register_deactivation_hook(
	__FILE__,
	static function () {
		wp_clear_scheduled_hook( Snapshots::CRON_HOOK );
	}
);
