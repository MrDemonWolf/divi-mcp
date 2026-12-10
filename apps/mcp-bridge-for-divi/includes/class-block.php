<?php
/**
 * One parsed block (or a run of freeform HTML between blocks).
 *
 * @package   MrDemonWolf\DiviMcp
 * @author    MrDemonWolf, Inc.
 * @copyright 2026 MrDemonWolf, Inc.
 * @license   GPL-3.0-or-later
 */

namespace MrDemonWolf\DiviMcp;

defined( 'ABSPATH' ) || exit;

/**
 * A node of the block tree. Mirrors the Block interface in apps/mcp/src/blocks.ts.
 */
final class Block {

	/**
	 * Full name, e.g. `divi/text`. Null for freeform HTML between blocks.
	 *
	 * @var string|null
	 */
	public $name;

	/**
	 * Attributes, decoded with objects kept as stdClass.
	 *
	 * @var \stdClass
	 */
	public $attrs;

	/**
	 * Child blocks, in order.
	 *
	 * @var Block[]
	 */
	public $inner = array();

	/**
	 * Raw HTML pieces; null marks where the next child block goes.
	 *
	 * @var array<int, string|null>
	 */
	public $inner_content = array();

	/**
	 * Whether the block is written as `<!-- wp:x /-->`.
	 *
	 * @var bool
	 */
	public $self_closing = false;

	/**
	 * Original opener text, reused while the block is not dirty.
	 *
	 * @var string|null
	 */
	public $raw_open;

	/**
	 * Original closer text.
	 *
	 * @var string|null
	 */
	public $raw_close;

	/**
	 * Set when attrs changed; forces the opener to be regenerated.
	 *
	 * @var bool
	 */
	public $dirty = false;

	/**
	 * Create a block.
	 *
	 * @param string|null    $name  Block name.
	 * @param \stdClass|null $attrs Attributes.
	 */
	public function __construct( ?string $name, ?\stdClass $attrs = null ) {
		$this->name  = $name;
		$this->attrs = $attrs ?? new \stdClass();
	}
}
