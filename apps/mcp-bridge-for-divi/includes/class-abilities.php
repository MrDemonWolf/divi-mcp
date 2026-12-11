<?php
/**
 * WordPress Abilities for divi-mcp, served as an MCP server over HTTP.
 *
 * When the MCP Adapter plugin (WordPress.org slug mcp-adapter) is active, the
 * Divi operations are registered as abilities and exposed as a dedicated MCP
 * server at /wp-json/mdw-divi-mcp/v1/mcp, so an MCP client can connect to the
 * site directly with no local Node server. Without the adapter nothing here
 * runs. Authentication is the adapter's: a logged-in user or an Application
 * Password.
 *
 * Every permission_callback applies the same rules as the matching REST
 * route, through the same helpers in class-rest.php.
 *
 * @package   MrDemonWolf\DiviMcp
 * @author    MrDemonWolf, Inc.
 * @copyright 2026 MrDemonWolf, Inc.
 * @license   GPL-3.0-or-later
 */

namespace MrDemonWolf\DiviMcp;

defined( 'ABSPATH' ) || exit;

/**
 * Ability registration, permissions and the MCP server.
 */
final class Abilities {

	const CATEGORY  = 'divi-mcp';
	const SERVER_ID = 'divi-mcp';
	const ROUTE     = 'mcp';
	const ADAPTER   = '\WP\MCP\Core\McpAdapter';

	const INSTRUCTIONS = 'Edit Divi 5 pages as a tree. Read with divi-mcp-page-get (outline first, then view=node for detail), edit with divi-mcp-page-edit using the checksum from that read. Every write is snapshotted; undo with divi-mcp-snapshots. Use design tokens from divi-mcp-design-get instead of hard-coded colors. For plain WordPress jobs (post titles, categories, media, menus, site title) use the core WordPress abilities.';

	/**
	 * Raw body of the current MCP request (keeps `{}` vs `[]` in edit patches).
	 *
	 * @var string|null
	 */
	private static $raw_body = null;

	/** Hook in. Everything is a no-op unless the MCP Adapter plugin is active. */
	public static function register(): void {
		add_action( 'wp_abilities_api_categories_init', array( self::class, 'register_category' ) );
		add_action( 'wp_abilities_api_init', array( self::class, 'register_abilities' ) );
		add_action( 'mcp_adapter_init', array( self::class, 'create_server' ) );
	}

	/** Whether the MCP Adapter plugin is loaded. */
	public static function adapter_active(): bool {
		return class_exists( self::ADAPTER );
	}

	/** The ability category. */
	public static function register_category(): void {
		if ( ! self::adapter_active() || ! function_exists( 'wp_register_ability_category' ) ) {
			return;
		}
		wp_register_ability_category(
			self::CATEGORY,
			array(
				'label'       => 'Divi (divi-mcp)',
				'description' => 'Read and edit Divi 5 layouts safely: tree edits, validation, snapshots, design, SEO, Theme Builder and Library.',
			)
		);
	}

	/**
	 * Create the dedicated MCP server. Fires on the adapter's mcp_adapter_init.
	 *
	 * @param object $adapter The \WP\MCP\Core\McpAdapter instance.
	 */
	public static function create_server( $adapter ): void {
		if ( ! is_object( $adapter ) || ! method_exists( $adapter, 'create_server' ) ) {
			return;
		}
		add_filter( 'rest_pre_dispatch', array( self::class, 'capture_body' ), 10, 3 );
		$adapter->create_server(
			self::SERVER_ID,
			REST_NS,
			self::ROUTE,
			'divi-mcp',
			self::INSTRUCTIONS,
			VERSION,
			array( '\WP\MCP\Transport\HttpTransport' ),
			'\WP\MCP\Infrastructure\ErrorHandling\ErrorLogMcpErrorHandler',
			'\WP\MCP\Infrastructure\Observability\NullMcpObservabilityHandler',
			array_keys( self::definitions() ),
			array(),
			array(),
			// Every tool needs at least edit_posts; each ability then checks its own rules.
			static fn() => current_user_can( 'edit_posts' )
		);
	}

	/**
	 * Keep the raw JSON-RPC body of requests to our endpoint.
	 *
	 * @param mixed                                 $result  Dispatch result so far (returned unchanged).
	 * @param \WP_REST_Server                       $server  Server.
	 * @param \WP_REST_Request<array<string,mixed>> $request Request.
	 * @return mixed
	 */
	public static function capture_body( $result, $server, $request ) {
		if ( $request instanceof \WP_REST_Request && '/' . REST_NS . '/' . self::ROUTE === $request->get_route() ) {
			self::$raw_body = $request->get_body();
		}
		return $result;
	}

	/**
	 * Swap each set_attrs patch for the same patch decoded from the raw request,
	 * which keeps empty objects as `{}`. WordPress decodes tool arguments into
	 * associative arrays, where `{}` and `[]` look the same. A patch is swapped
	 * only when it matches the decoded input exactly.
	 *
	 * @param array<int, mixed> $ops Ops from the ability input.
	 * @return array<int, mixed>
	 */
	public static function raw_patches( array $ops ): array {
		$ops = array_values( $ops );
		if ( null === self::$raw_body ) {
			return $ops;
		}
		try {
			$msg = Json::decode( self::$raw_body );
		} catch ( \InvalidArgumentException $e ) {
			return $ops;
		}
		$raw = Tree::get( $msg, array( 'params', 'arguments', 'ops' ) );
		if ( ! is_array( $raw ) || count( $raw ) !== count( $ops ) ) {
			return $ops;
		}
		foreach ( $ops as $i => $op ) {
			$patch = $raw[ $i ] instanceof \stdClass ? Json::prop( $raw[ $i ], 'patch' ) : null;
			if ( is_array( $op ) && isset( $op['patch'] ) && $patch instanceof \stdClass && Json::to_assoc( $patch ) == $op['patch'] ) { // phpcs:ignore Universal.Operators.StrictComparisons.LooseEqual -- arrays from two decoders; values compare by value.
				$ops[ $i ]['patch'] = $patch;
			}
		}
		return $ops;
	}

	/** Register every ability. */
	public static function register_abilities(): void {
		if ( ! self::adapter_active() || ! function_exists( 'wp_register_ability' ) ) {
			return;
		}
		foreach ( self::definitions() as $name => $def ) {
			$meta = array( 'show_in_rest' => false );
			if ( ! empty( $def['readonly'] ) ) {
				$meta['annotations'] = array(
					'readonly'    => true,
					'destructive' => false,
					'idempotent'  => true,
				);
			}
			$execute = $def['execute'];
			wp_register_ability(
				$name,
				array(
					'label'               => $def['label'],
					'description'         => $def['description'],
					'category'            => self::CATEGORY,
					'input_schema'        => $def['input'],
					'output_schema'       => $def['output'],
					'execute_callback'    => static fn( $input = null ) => Tools::run( static fn() => $execute( is_array( $input ) ? $input : array() ) ),
					'permission_callback' => $def['permission'],
					'meta'                => $meta,
				)
			);
		}
	}

	// ---------- permissions (same rules as the REST routes) ----------

	/**
	 * Input array from whatever the ability passes.
	 *
	 * @param mixed $input Input.
	 * @return array<string, mixed>
	 */
	private static function in( $input ): array {
		return is_array( $input ) ? $input : array();
	}

	/**
	 * Edit rights on one post id (as the /posts/{id} routes).
	 *
	 * @param mixed $id Post id.
	 */
	private static function can_edit_id( $id ): bool {
		return is_numeric( $id ) && Rest::can_edit_post( Tools::req( array( 'id' => (int) $id ) ) );
	}

	/**
	 * Permission for divi-mcp/page-create.
	 *
	 * @param mixed $input Input.
	 */
	public static function can_page_create( $input ): bool {
		$a = self::in( $input );
		if ( isset( $a['from_id'] ) ) {
			return Rest::can_duplicate(
				Tools::req(
					array(
						'id'     => (int) $a['from_id'],
						'status' => $a['status'] ?? 'draft',
					)
				)
			);
		}
		return Rest::can_create(
			Tools::req(
				array(
					'type'   => $a['type'] ?? null,
					'status' => $a['status'] ?? 'draft',
				)
			)
		);
	}

	/**
	 * Permission for divi-mcp/snapshots.
	 *
	 * @param mixed $input Input.
	 */
	public static function can_snapshots( $input ): bool {
		$a = self::in( $input );
		if ( ! Rest::can_edit_snapshot_parent( Tools::req( array( 'post_id' => (int) ( $a['id'] ?? 0 ) ) ) ) ) {
			return false;
		}
		if ( isset( $a['preview'] ) && ! Rest::can_restore( Tools::req( array( 'id' => (int) $a['preview'] ) ) ) ) {
			return false;
		}
		return ! isset( $a['restore'] ) || Rest::can_restore( Tools::req( array( 'id' => (int) $a['restore'] ) ) );
	}

	/**
	 * Permission for divi-mcp/seo: edit rights on every page it touches.
	 * Advanced fields (canonical, noindex) are checked inside Seo::set.
	 *
	 * @param mixed $input Input.
	 */
	public static function can_seo( $input ): bool {
		$a   = self::in( $input );
		$ids = array();
		if ( isset( $a['id'] ) ) {
			$ids[] = $a['id'];
		}
		foreach ( (array) ( $a['ids'] ?? array() ) as $id ) {
			$ids[] = $id;
		}
		foreach ( (array) ( $a['items'] ?? array() ) as $item ) {
			$ids[] = is_array( $item ) ? ( $item['id'] ?? null ) : null;
		}
		if ( ! $ids ) {
			return current_user_can( 'edit_posts' );
		}
		foreach ( $ids as $id ) {
			if ( ! self::can_edit_id( $id ) ) {
				return false;
			}
		}
		return true;
	}

	/**
	 * Permission for divi-mcp/library.
	 *
	 * @param mixed $input Input.
	 */
	public static function can_library( $input ): bool {
		$a      = self::in( $input );
		$action = $a['action'] ?? '';
		$type   = Library::POST_TYPE;
		if ( 'save' === $action ) {
			if ( ! Rest::type_cap( $type, 'create_posts' ) || ! Rest::type_cap( $type, 'publish_posts' ) ) {
				return false;
			}
			return ! isset( $a['id'] ) || self::can_edit_id( $a['id'] );
		}
		if ( ! Rest::type_cap( $type, 'edit_posts' ) ) {
			return false;
		}
		return 'insert' !== $action || ( isset( $a['id'] ) && self::can_edit_id( $a['id'] ) );
	}

	/**
	 * Permission for divi-mcp/fields: SCF's capability for definitions,
	 * edit rights on the post for values.
	 *
	 * @param mixed $input Input.
	 */
	public static function can_fields( $input ): bool {
		$a      = self::in( $input );
		$action = $a['action'] ?? '';
		if ( in_array( $action, array( 'values', 'set' ), true ) ) {
			return isset( $a['id'] ) && self::can_edit_id( $a['id'] );
		}
		if ( in_array( $action, array( 'export', 'import' ), true ) ) {
			return Fields::can_manage();
		}
		return current_user_can( 'edit_posts' );
	}

	// ---------- definitions ----------

	/**
	 * Integer schema.
	 *
	 * @param string $description Description.
	 * @param int    $min         Minimum.
	 * @return array<string, mixed>
	 */
	private static function int( string $description = '', ?int $min = null ): array {
		$s = array( 'type' => 'integer' );
		if ( null !== $min ) {
			$s['minimum'] = $min;
		}
		return '' === $description ? $s : $s + array( 'description' => $description );
	}

	/**
	 * String schema.
	 *
	 * @param string             $description Description.
	 * @param array<int, string> $choices     Allowed values.
	 * @return array<string, mixed>
	 */
	private static function str( string $description = '', array $choices = array() ): array {
		$s = array( 'type' => 'string' );
		if ( $choices ) {
			$s['enum'] = $choices;
		}
		return '' === $description ? $s : $s + array( 'description' => $description );
	}

	/**
	 * Object schema.
	 *
	 * @param array<string, mixed> $props    Properties.
	 * @param array<int, string>   $required Required keys.
	 * @return array<string, mixed>
	 */
	private static function obj( array $props, array $required = array() ): array {
		$s = array(
			'type'       => 'object',
			'properties' => $props,
		);
		if ( $required ) {
			$s['required'] = $required;
		}
		return $s;
	}

	/**
	 * Any JSON value.
	 *
	 * @return array<string, mixed>
	 */
	private static function any(): array {
		return array( 'type' => array( 'string', 'number', 'integer', 'boolean', 'object', 'array', 'null' ) );
	}

	/**
	 * Output schema for a write result.
	 *
	 * @return array<string, mixed>
	 */
	private static function write_output(): array {
		return self::obj(
			array(
				'id'          => array( 'type' => 'integer' ),
				'checksum'    => array( 'type' => 'string' ),
				'snapshot_id' => array( 'type' => array( 'integer', 'null' ) ),
				'link'        => array( 'type' => 'string' ),
				'log'         => array(
					'type'  => 'array',
					'items' => array( 'type' => 'string' ),
				),
				'validation'  => array( 'type' => 'object' ),
			)
		);
	}

	/**
	 * Every ability: name => label, description, schemas, permission and execute callbacks.
	 *
	 * @return array<string, array<string, mixed>>
	 */
	public static function definitions(): array {
		$edit_posts = static fn() => current_user_can( 'edit_posts' );
		$edit_id    = static fn( $input = null ) => self::can_edit_id( self::in( $input )['id'] ?? null );
		$types      = array( 'page', 'post', 'project', 'et_header_layout', 'et_body_layout', 'et_footer_layout', 'et_pb_layout' );
		$area       = self::obj(
			array(
				'markup'    => self::str( 'Divi markup for a NEW layout' ),
				'layout_id' => self::int( 'Reuse an existing layout of this area; 0 removes it (Divi default shows)', 0 ),
				'title'     => self::str(),
				'enabled'   => array(
					'type'        => 'boolean',
					'description' => 'false hides this area (e.g. no header on a landing page)',
				),
			)
		);
		$seo_fields = array(
			'type'                 => 'object',
			'description'          => 'Only the fields to change; "" clears a field',
			'properties'           => array(
				'title'         => self::str(),
				'description'   => self::str(),
				'focus_keyword' => self::str(),
				'canonical'     => self::str(),
				'noindex'       => array( 'type' => 'boolean' ),
			),
			'additionalProperties' => false,
		);
		$variable   = array(
			'type'                 => 'object',
			'additionalProperties' => array(
				'type'       => array( 'object', 'null' ),
				'properties' => array(
					'value' => self::any(),
					'label' => self::str(),
				),
			),
		);

		return array(
			'divi-mcp/handshake'     => array(
				'label'       => 'Site info',
				'description' => 'Check the plugin, WordPress, PHP and Divi versions on this site, the signed-in user and the post types divi-mcp can edit.',
				'readonly'    => true,
				'input'       => self::obj( array() ),
				'output'      => self::obj(
					array(
						'plugin'    => self::str(),
						'wordpress' => self::str(),
						'divi'      => array( 'type' => array( 'string', 'null' ) ),
						'divi5'     => array( 'type' => 'boolean' ),
						'site'      => self::str(),
						'user'      => self::str(),
					)
				),
				'permission'  => $edit_posts,
				'execute'     => static fn() => Tools::handshake(),
			),
			'divi-mcp/page-list'     => array(
				'label'       => 'List pages',
				'description' => 'List pages, posts, Divi projects or Theme Builder layouts (header/body/footer). Returns id, title, status and whether Divi 5 built it.',
				'readonly'    => true,
				'input'       => self::obj(
					array(
						'type'   => self::str( '', $types ),
						'search' => self::str(),
						'status' => self::str( '', array( 'any', 'publish', 'draft', 'private', 'pending', 'future' ) ),
						'page'   => self::int( '', 1 ),
					)
				),
				'output'      => self::obj(
					array(
						'items' => array( 'type' => 'array' ),
						'total' => array( 'type' => 'integer' ),
						'pages' => array( 'type' => 'integer' ),
					)
				),
				'permission'  => static fn( $input = null ) => Rest::can_list( Tools::req( array( 'type' => self::in( $input )['type'] ?? null ) ) ),
				'execute'     => array( Tools::class, 'page_list' ),
			),
			'divi-mcp/page-get'      => array(
				'label'       => 'Read a page',
				'description' => 'Read a Divi page. view=outline (default) gives one line per block with its path; view=node gives one block\'s full attrs and markup; view=markup gives the whole page; view=rendered gives the visible text Divi renders (use it to check a module did not render empty); view=validate checks the structure against Divi\'s module catalog. Always returns the checksum that edits must pass back.',
				'readonly'    => true,
				'input'       => self::obj(
					array(
						'id'    => self::int(),
						'view'  => self::str( '', array( 'outline', 'node', 'markup', 'rendered', 'validate' ) ),
						'path'  => self::str( 'Block path for view=node, or subtree root for view=outline' ),
						'depth' => self::int( 'Outline depth limit', 0 ),
					),
					array( 'id' )
				),
				'output'      => self::obj(
					array(
						'id'       => array( 'type' => 'integer' ),
						'checksum' => self::str(),
						'view'     => self::str(),
						'text'     => self::str(),
					)
				),
				'permission'  => $edit_id,
				'execute'     => array( Tools::class, 'page_get' ),
			),
			'divi-mcp/page-find'     => array(
				'label'       => 'Find blocks',
				'description' => 'Find blocks by module name (e.g. "text", "button"), admin label, or visible text. Returns paths.',
				'readonly'    => true,
				'input'       => self::obj(
					array(
						'id'     => self::int(),
						'module' => self::str(),
						'label'  => self::str(),
						'text'   => self::str(),
					),
					array( 'id' )
				),
				'output'      => self::obj(
					array(
						'checksum' => self::str(),
						'hits'     => array( 'type' => 'array' ),
					)
				),
				'permission'  => $edit_id,
				'execute'     => array( Tools::class, 'page_find' ),
			),
			'divi-mcp/page-edit'     => array(
				'label'       => 'Edit a page',
				'description' => 'Edit a page with ordered operations: set_attrs (merge patch), insert, replace, remove, move. Paths are re-resolved after each op. Needs the checksum from your last read; if the page changed since, the edit is refused. An edit that adds Divi structure errors is refused. Every write snapshots the old version first.',
				'input'       => self::obj(
					array(
						'id'       => self::int(),
						'checksum' => self::str(),
						'ops'      => array(
							'type'     => 'array',
							'minItems' => 1,
							'items'    => self::obj(
								array(
									'op'     => self::str( '', array( 'set_attrs', 'insert', 'replace', 'remove', 'move' ) ),
									'path'   => self::str( 'Block path (set_attrs, replace, remove, move)' ),
									'patch'  => array(
										'type'        => 'object',
										'description' => 'set_attrs: JSON Merge Patch; nested objects merge, null deletes a key',
									),
									'parent' => self::str( 'insert/move: container path; "" is the document root' ),
									'index'  => self::int( 'insert/move: child position; omit to append', 0 ),
									'markup' => self::str( 'insert/replace: Divi block markup for the new block(s)' ),
								),
								array( 'op' )
							),
						),
						'dry_run'  => array( 'type' => 'boolean' ),
						'reason'   => self::str( 'Short note saved with the snapshot' ),
					),
					array( 'id', 'checksum', 'ops' )
				),
				'output'      => self::write_output(),
				'permission'  => $edit_id,
				'execute'     => array( Tools::class, 'page_edit' ),
			),
			'divi-mcp/page-write'    => array(
				'label'       => 'Replace page markup',
				'description' => 'Replace a page\'s whole Divi markup. Prefer divi-mcp-page-edit for partial changes. Needs the checksum from your last read; snapshots first.',
				'input'       => self::obj(
					array(
						'id'       => self::int(),
						'checksum' => self::str(),
						'markup'   => self::str(),
						'reason'   => self::str(),
					),
					array( 'id', 'checksum', 'markup' )
				),
				'output'      => self::write_output(),
				'permission'  => $edit_id,
				'execute'     => array( Tools::class, 'page_write' ),
			),
			'divi-mcp/page-create'   => array(
				'label'       => 'Create a page',
				'description' => 'Create a page (draft by default) from Divi block markup, or duplicate an existing one with from_id (a byte-for-byte copy with its template, featured image and terms; SEO fields are not copied). The divi/placeholder wrapper is added to new markup if missing.',
				'input'       => self::obj(
					array(
						'title'   => array(
							'type'        => 'string',
							'minLength'   => 1,
							'description' => 'Required with markup; defaults to "<source> (copy)" with from_id',
						),
						'markup'  => self::str(),
						'from_id' => self::int( 'Duplicate this page/post/project instead of using markup' ),
						'type'    => self::str( '', array( 'page', 'post', 'project' ) ),
						'status'  => self::str( '', array( 'draft', 'publish', 'private', 'pending' ) ),
					)
				),
				'output'      => self::write_output(),
				'permission'  => array( self::class, 'can_page_create' ),
				'execute'     => array( Tools::class, 'page_create' ),
			),
			'divi-mcp/snapshots'     => array(
				'label'       => 'Snapshots',
				'description' => 'List a page\'s automatic snapshots (kind "content" for page edits, "meta" for SEO and field value changes; id=0 lists site-wide "design" and "fields" snapshots), preview a restore, or restore one. preview=<snapshot id> changes nothing: it shows the blocks a restore would remove and add, structure errors before and after, and restore_with (the args for the restore, including the checksum, so the restore fails if the page changes after review). Content restores need the page\'s current checksum; SEO restores do not. A restore is itself snapshotted, so it can be undone.',
				'input'       => self::obj(
					array(
						'id'       => self::int( 'Page id, or 0 for site-wide design snapshots' ),
						'preview'  => self::int( 'Snapshot id to preview a restore of (changes nothing)' ),
						'restore'  => self::int( 'Snapshot id to restore' ),
						'checksum' => self::str( 'Current page checksum, required with restore' ),
					),
					array( 'id' )
				),
				'output'      => self::obj( array( 'snapshots' => array( 'type' => 'array' ) ) ),
				'permission'  => array( self::class, 'can_snapshots' ),
				'execute'     => array( Tools::class, 'snapshots' ),
			),
			'divi-mcp/design-get'    => array(
				'label'       => 'Read the design system',
				'description' => 'Read the site design system: global colors (gcid-*), design variables (gvid-*) and presets. Use the returned ids/tokens in markup instead of hard-coded values.',
				'readonly'    => true,
				'input'       => self::obj( array( 'section' => self::str( '', array( 'all', 'colors', 'variables', 'presets' ) ) ) ),
				'output'      => self::obj( array() ),
				'permission'  => $edit_posts,
				'execute'     => array( Tools::class, 'design_get' ),
			),
			'divi-mcp/design-set'    => array(
				'label'       => 'Change colors and variables',
				'description' => 'Change global colors and design variables through Divi\'s own APIs. colors: {"gcid-brand-navy": {"color": "#0A1633", "label": "Brand Navy"}} (null deletes a custom color and archives a variable, since Divi never drops variable ids; Customizer colors can be changed, not deleted). variables: {"numbers": {"gvid-gap": {"value": "32px", "label": "Gap"}}, "fonts": {"--et_global_heading_font": {"value": "Montserrat"}}} (types: numbers, strings, images, links, colors, fonts, gradients). Takes a site-wide snapshot first; undo with divi-mcp-snapshots id=0. Rebuilds Divi CSS for the whole site, so batch changes into one call.',
				'input'       => self::obj(
					array(
						'colors'    => array(
							'type'                 => 'object',
							'additionalProperties' => array(
								'type'       => array( 'object', 'null' ),
								'properties' => array(
									'color'  => self::str(),
									'label'  => self::str(),
									'status' => self::str( '', array( 'active', 'inactive' ) ),
								),
							),
						),
						'variables' => self::obj(
							array(
								'numbers'   => $variable,
								'strings'   => $variable,
								'images'    => $variable,
								'links'     => $variable,
								'colors'    => $variable,
								'fonts'     => $variable,
								'gradients' => $variable,
							)
						),
						'reason'    => self::str(),
					)
				),
				'output'      => self::obj( array( 'snapshot_id' => array( 'type' => array( 'integer', 'null' ) ) ) ),
				'permission'  => array( Design::class, 'can_manage' ),
				'execute'     => array( Tools::class, 'design_set' ),
			),
			'divi-mcp/presets'       => array(
				'label'       => 'Presets',
				'description' => 'Divi presets (reusable module styles). action=list shows presets per module (optionally one module). action=import adds presets through Divi\'s import path, shape {"module": {"divi/button": {"items": {"<id>": {"name": "Primary", "moduleName": "divi/button", "attrs": {...same attrs as the module...}}}}}}; Divi dedupes and may remap ids (returned). action=update patches one preset: kind, name (module name), id, attrs (merge patch), label, make_default. Every write snapshots colors, variables and presets; undo with divi-mcp-snapshots id=0. Use presets by setting a module\'s "modulePreset": ["<id>"].',
				'input'       => self::obj(
					array(
						'action'       => self::str( '', array( 'list', 'import', 'update' ) ),
						'module'       => self::str( 'Module name, e.g. divi/button (list filter, or update target)' ),
						'presets'      => array( 'type' => 'object' ),
						'kind'         => self::str( '', array( 'module', 'group' ) ),
						'id'           => self::str(),
						'attrs'        => array( 'type' => 'object' ),
						'label'        => self::str(),
						'make_default' => array( 'type' => 'boolean' ),
						'reason'       => self::str(),
					),
					array( 'action' )
				),
				'output'      => self::obj( array() ),
				'permission'  => static fn( $input = null ) => 'list' === ( self::in( $input )['action'] ?? '' ) ? current_user_can( 'edit_posts' ) : Design::can_manage(),
				'execute'     => array( Tools::class, 'presets' ),
			),
			'divi-mcp/cache-flush'   => array(
				'label'       => 'Flush Divi CSS',
				'description' => 'Clear Divi\'s generated CSS (and known page-cache plugins) for one page, or site-wide when id is omitted (admin only).',
				'input'       => self::obj( array( 'id' => self::int() ) ),
				'output'      => self::obj(
					array(
						'flushed' => self::str(),
						'via'     => self::str(),
					)
				),
				'permission'  => static fn( $input = null ) => Rest::can_flush( Tools::req( array( 'post_id' => self::in( $input )['id'] ?? null ) ) ),
				'execute'     => array( Tools::class, 'cache_flush' ),
			),
			'divi-mcp/theme-builder' => array(
				'label'       => 'Theme Builder',
				'description' => 'Theme Builder templates (header, body, footer). action=list shows templates, their conditions and layout ids. action=save creates or updates a template: default=true targets the site-wide Default Website Template; otherwise pass use_on conditions such as "singular:post_type:page:all", "singular:post_type:page:id:12", "homepage", "archive:taxonomy:category:all", "404". Each area takes new markup, an existing layout_id, or enabled:false. To change an existing header/footer design, edit its layout id with divi-mcp-page-edit instead (snapshotted).',
				'input'       => self::obj(
					array(
						'action'       => self::str( '', array( 'list', 'save' ) ),
						'template_id'  => self::int(),
						'default'      => array( 'type' => 'boolean' ),
						'title'        => self::str(),
						'use_on'       => array(
							'type'  => 'array',
							'items' => self::str(),
						),
						'exclude_from' => array(
							'type'  => 'array',
							'items' => self::str(),
						),
						'header'       => $area,
						'body'         => $area,
						'footer'       => $area,
					),
					array( 'action' )
				),
				'output'      => self::obj( array() ),
				'permission'  => array( ThemeBuilder::class, 'can_manage' ),
				'execute'     => array( Tools::class, 'theme_builder' ),
			),
			'divi-mcp/seo'           => array(
				'label'       => 'SEO fields',
				'description' => 'SEO title, description, focus keyword, canonical and noindex, for whichever SEO plugin is active (Rank Math, Yoast SEO, The SEO Framework, SEOPress). action=get reads one or more pages; set changes one page; for several pages use plan (shows current vs new, hints, and a plan_hash) then apply with the same items and plan_hash, which is refused if anything changed in between. Every change is snapshotted; undo with divi-mcp-snapshots restore (no checksum needed).',
				'input'       => self::obj(
					array(
						'action'    => self::str( '', array( 'get', 'set', 'plan', 'apply' ) ),
						'id'        => self::int( 'Page id for get/set' ),
						'ids'       => array(
							'type'        => 'array',
							'items'       => self::int(),
							'maxItems'    => 50,
							'description' => 'Several page ids for get',
						),
						'fields'    => $seo_fields,
						'items'     => array(
							'type'        => 'array',
							'minItems'    => 1,
							'maxItems'    => 50,
							'items'       => self::obj(
								array(
									'id'     => self::int(),
									'fields' => $seo_fields,
								),
								array( 'id', 'fields' )
							),
							'description' => 'For plan/apply',
						),
						'plan_hash' => self::str( 'From plan; required for apply' ),
						'reason'    => self::str(),
					),
					array( 'action' )
				),
				'output'      => self::obj( array() ),
				'permission'  => array( self::class, 'can_seo' ),
				'execute'     => array( Tools::class, 'seo' ),
			),
			'divi-mcp/library'       => array(
				'label'       => 'Divi Library',
				'description' => 'Divi Library. list: saved layouts, sections, rows and modules (filter by type, scope, search). save: put a block from a page (id + path + checksum) or new markup into the library; global: true makes it a global item and, for a page block, swaps that block for a live reference so later edits to the item show everywhere. insert: add a library item to a page under parent at index (global items go in as a reference; others are copied). Edit an item itself with divi-mcp-page-get / divi-mcp-page-edit using its library id.',
				'input'       => self::obj(
					array(
						'action'     => self::str( '', array( 'list', 'save', 'insert' ) ),
						'type'       => self::str( 'list filter, or the type of new markup for save', array( 'layout', 'section', 'row', 'module' ) ),
						'scope'      => self::str( 'list filter', array( 'global', 'non_global' ) ),
						'search'     => self::str(),
						'name'       => self::str( 'save: library item name' ),
						'global'     => array(
							'type'        => 'boolean',
							'description' => 'save: make a global item (default false)',
						),
						'categories' => array(
							'type'        => 'array',
							'items'       => self::str(),
							'maxItems'    => 10,
							'description' => 'save: library category names (created if missing)',
						),
						'id'         => self::int( 'save: source page id; insert: target page id' ),
						'path'       => self::str( 'save: block path on the source page' ),
						'checksum'   => self::str( 'Page checksum from your last read (save from a page, insert)' ),
						'markup'     => self::str( 'save: Divi markup instead of a page block' ),
						'item'       => self::int( 'insert: library item id' ),
						'parent'     => self::str( 'insert: parent path ("0" = top of the page, inside the placeholder)' ),
						'index'      => self::int( '', 0 ),
					),
					array( 'action' )
				),
				'output'      => self::obj( array() ),
				'permission'  => array( self::class, 'can_library' ),
				'execute'     => array( Tools::class, 'library' ),
			),
			'divi-mcp/fields'        => array(
				'label'       => 'Secure Custom Fields',
				'description' => 'Secure Custom Fields (SCF/ACF) data model and values. list: field groups with their fields, SCF post types and taxonomies. export: full definitions (keys, or all) as SCF\'s Tools screen exports them. import: create or update definitions (items in the export shape; field group keys start group_, fields field_, post types post_type_, taxonomies taxonomy_); previews by default (dry_run: false applies) and takes a site-wide snapshot first: undo with divi-mcp-snapshots id=0. values: a post\'s applicable fields with raw values and a checksum. set: change values by field name (single-value field types only) with that checksum; SCF validates each value, the change is snapshotted (undo with divi-mcp-snapshots id=<post>) and read back.',
				'input'       => self::obj(
					array(
						'action'   => self::str( '', array( 'list', 'export', 'import', 'values', 'set' ) ),
						'keys'     => array(
							'type'        => 'array',
							'items'       => self::str(),
							'description' => 'export: definition keys; omit for all',
						),
						'items'    => array(
							'type'        => 'array',
							'items'       => array( 'type' => 'object' ),
							'maxItems'    => 50,
							'description' => 'import: definitions in the export shape',
						),
						'dry_run'  => array(
							'type'        => 'boolean',
							'description' => 'import: false applies; default true previews',
						),
						'id'       => self::int( 'values/set: post id' ),
						'values'   => array(
							'type'        => 'object',
							'description' => 'set: field name => value',
						),
						'checksum' => self::str( 'set: checksum from action=values' ),
						'reason'   => self::str(),
					),
					array( 'action' )
				),
				'output'      => self::obj( array() ),
				'permission'  => array( self::class, 'can_fields' ),
				'execute'     => array( Tools::class, 'fields' ),
			),
		);
	}
}
