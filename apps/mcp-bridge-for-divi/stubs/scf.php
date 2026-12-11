<?php
/**
 * PHPStan stubs for the Secure Custom Fields (ACF-compatible) functions the
 * plugin calls. Not shipped in the plugin zip.
 *
 * @phpcs:ignoreFile
 *
 * @package   MrDemonWolf\DiviMcp
 * @copyright 2026 MrDemonWolf, Inc.
 * @license   GPL-3.0-or-later
 */

/** @return mixed */
function acf_get_setting( string $name, $value = null ) {}
/** @return array<int,array<string,mixed>> */
function acf_get_field_groups( array $filter = array() ): array {}
/** @return array<int,array<string,mixed>>|false */
function acf_get_fields( $parent ) {}
/** @return array<int,array<string,mixed>> */
function acf_get_internal_post_type_posts( string $post_type = 'acf-field-group', array $filter = array() ): array {}
/** @return array<string,mixed>|false */
function acf_get_internal_post_type( $id, string $post_type ) {}
/** @return \WP_Post|false */
function acf_get_internal_post_type_post( $id, string $post_type ) {}
/** @return array<string,mixed> */
function acf_prepare_internal_post_type_for_export( array $post = array(), string $post_type = 'acf-field-group' ): array {}
/** @return array<string,mixed> */
function acf_import_internal_post_type( array $post, string $post_type ): array {}
/** @return bool */
function acf_trash_internal_post_type( $id, string $post_type ): bool {}
/** @return bool|string */
function acf_validate_value( $value, array $field, string $input ) {}
/** @return bool|int */
function update_field( string $selector, $value, $post_id = false ) {}
