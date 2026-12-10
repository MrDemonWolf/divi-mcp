<?php
/**
 * Signatures of the MCP Adapter plugin APIs this plugin calls, for static
 * analysis only. Never loaded at runtime. Taken from mcp-adapter 0.7.2
 * (GPL-2.0-or-later, https://github.com/WordPress/mcp-adapter).
 *
 * @phpcs:ignoreFile
 */

namespace WP\MCP\Core {
	class McpAdapter {
		public static function instance(): self {}
		/**
		 * @param array<int, class-string> $mcp_transports
		 * @param array<int, string>       $tools
		 * @param array<int, string>       $resources
		 * @param array<int, string>       $prompts
		 * @return self|\WP_Error
		 */
		public function create_server( string $server_id, string $server_route_namespace, string $server_route, string $server_name, string $server_description, string $server_version, array $mcp_transports, ?string $error_handler, ?string $observability_handler = null, array $tools = array(), array $resources = array(), array $prompts = array(), ?callable $transport_permission_callback = null ) {}
	}
}
