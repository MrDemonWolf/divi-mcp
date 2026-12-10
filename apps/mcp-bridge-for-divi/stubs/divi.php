<?php
/**
 * Signatures of the Divi 5 APIs this plugin calls, for static analysis only.
 * Never loaded at runtime. Taken from Divi 5.18.2 (GPL-2.0-or-later).
 *
 * @phpcs:ignoreFile
 */

namespace {
	const ET_BUILDER_PRODUCT_VERSION = '5.18.2';
	/** Set by the SQLite integration (WordPress Studio / Playground); absent on MySQL. */
	const DB_ENGINE = 'mysql';

	/** @return int */
	function et_theme_builder_get_theme_builder_post_id( bool $live, bool $create = true ) {}
	/** @return int[] */
	function et_theme_builder_get_theme_builder_template_ids( bool $live, int $theme_builder_id = 0 ) {}
	/** @param array<string,mixed> $options @return int|\WP_Error */
	function et_theme_builder_insert_layout( array $options ) {}
	/** @param array<string,mixed> $template @return int|false */
	function et_theme_builder_store_template( int $theme_builder_id, array $template, bool $allow_default ) {}
	/** @param int[]|string $post_ids */
	function et_theme_builder_clear_wp_cache( $post_ids = 'all' ): void {}
	/** @param int|string $post_id */
	function et_core_clear_wp_cache( $post_id = '' ): void {}

	class ET_Core_PageResource {
		/** @param int|string $post_id */
		public static function remove_static_resources( $post_id, string $owner = 'core', bool $force = false, string $slug = 'all', bool $preserve_vb_files = false, bool $delete_files = false, bool $skip_external_cache = false ): void {}
		/** @param int[]|string $post_ids */
		public static function clear_post_meta_caches( $post_ids ): void {}
	}

	function et_pb_is_allowed( string $action ): bool {}

	/** Yoast's service locator. */
	function YoastSEO(): object {}
}

namespace ET\Builder\Packages\ModuleLibrary {
	class ModuleRegistration {
		/** @return array<string,array<string,mixed>> */
		public static function get_all_core_modules_metadata(): array {}
	}
}

namespace ET\Builder\Packages\GlobalData {
	class GlobalData {
		/** @return array<string,mixed> */
		public static function get_global_colors(): array {}
		/** @return array<string,mixed> */
		public static function get_global_variables(): array {}
		/** @param array<string,mixed> $data */
		public static function set_global_colors( array $data, bool $already_sanitized = false ): void {}
		/** @param array<string,mixed> $data @param array<string,mixed>|null $expected_variables */
		public static function set_global_variables( array $data, ?array $expected_variables = null ): ?\WP_Error {}
	}
	class GlobalPreset {
		/** @return array<string,mixed> */
		public static function get_data(): array {}
		/** @return array<string,mixed> */
		public static function get_data_used_in_content( string $content ): array {}
		/** @param array<string,mixed> $data @return array<string,mixed> */
		public static function save_data( array $data, bool $skip_external_cache = false ): array {}
		/** @param array<string,mixed> $presets @return array<string,mixed> */
		public static function process_presets_for_import( array $presets, bool $auto_save = true, bool $skip_external_cache = false ): array {}
	}
}

namespace ET\Builder\VisualBuilder\PluginCompat\Seo {
	class SeoRenderedContent {
		public static function render( string $content, int $post_id = 0 ): string {}
	}
}
