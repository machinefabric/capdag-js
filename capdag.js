// Cap URN JavaScript Implementation
// Follows the exact same rules as Rust, Go, and Objective-C implementations
//
// Dispatch, acceptance, equivalence, specificity and what a file is are
// decided by code generated from the proved model in ../formal (Lean) by
// lungo, in ./formal, not written here. It runs as WebAssembly, instantiated
// once when this module is first imported.

import { TaggedUrn, TaggedUrnError, Constraint, ErrorCodes as TaggedUrnErrorCodes } from 'tagged-urn';
import * as machineParser from './machine-parser.js';
import { load } from './formal/index.js';
import { Validator } from '@cfworker/json-schema';

const model = await load();

// Node's modules, for what works with the file system and with processes:
// cartridge discovery, installation records and directory hashes. They exist
// only under Node; elsewhere this module loads without them, and asking for
// them there is an error naming what needed them.
const node = (typeof process !== 'undefined' && process.versions && process.versions.node)
  ? {
      fs: await import('node:fs'),
      path: await import('node:path'),
      crypto: await import('node:crypto'),
      childProcess: await import('node:child_process'),
    }
  : null;

function nodeModules(what) {
  if (node === null) {
    throw new Error(`capdag: ${what} needs Node's file system and processes, which this runtime does not have`);
  }
  return node;
}

/**
 * Error types for Cap URN operations
 */
class CapUrnError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'CapUrnError';
    this.code = code;
  }
}

// Error codes
const ErrorCodes = {
  INVALID_FORMAT: 1,
  EMPTY_TAG: 2,
  INVALID_CHARACTER: 3,
  INVALID_TAG_FORMAT: 4,
  MISSING_CAP_PREFIX: 5,
  DUPLICATE_KEY: 6,
  UNTERMINATED_QUOTE: 8,
  INVALID_ESCAPE_SEQUENCE: 9,
  MISSING_IN_SPEC: 10,
  MISSING_OUT_SPEC: 11,
  EMPTY_VALUE: 12,
  INVALID_IN_SPEC: 13,
  INVALID_OUT_SPEC: 14,
  INVALID_EFFECT: 15,
  INVALID_EFFECT_APPLICATION: 16,
  ILLEGAL_DECLARATION: 17,
  // A value given twice in one set of values.
  DUPLICATE_VALUE: 18
};

// Note: All parsing is delegated to TaggedUrn from tagged-urn-js
// No duplicate state machine or parsing helpers needed here

/** The cap URN error a tagged URN's error is, by its code. */
const CAP_CODE_OF_TAGGED_CODE = Object.freeze({
  [TaggedUrnErrorCodes.INVALID_FORMAT]: ErrorCodes.INVALID_FORMAT,
  [TaggedUrnErrorCodes.EMPTY_TAG]: ErrorCodes.EMPTY_TAG,
  [TaggedUrnErrorCodes.INVALID_CHARACTER]: ErrorCodes.INVALID_CHARACTER,
  [TaggedUrnErrorCodes.INVALID_TAG_FORMAT]: ErrorCodes.INVALID_TAG_FORMAT,
  [TaggedUrnErrorCodes.MISSING_PREFIX]: ErrorCodes.MISSING_CAP_PREFIX,
  [TaggedUrnErrorCodes.DUPLICATE_KEY]: ErrorCodes.DUPLICATE_KEY,
  [TaggedUrnErrorCodes.UNTERMINATED_QUOTE]: ErrorCodes.UNTERMINATED_QUOTE,
  [TaggedUrnErrorCodes.INVALID_ESCAPE_SEQUENCE]: ErrorCodes.INVALID_ESCAPE_SEQUENCE,
  [TaggedUrnErrorCodes.EMPTY_PREFIX]: ErrorCodes.MISSING_CAP_PREFIX,
  [TaggedUrnErrorCodes.PREFIX_MISMATCH]: ErrorCodes.MISSING_CAP_PREFIX,
  [TaggedUrnErrorCodes.WHITESPACE_IN_INPUT]: ErrorCodes.INVALID_CHARACTER,
  [TaggedUrnErrorCodes.DUPLICATE_VALUE]: ErrorCodes.DUPLICATE_VALUE,
});

function capUrnErrorFromTaggedUrn(e) {
  if (!(e instanceof TaggedUrnError)) {
    throw e;
  }
  const code = CAP_CODE_OF_TAGGED_CODE[e.code];
  if (code === undefined) {
    throw new Error(`capdag: tagged URN error code ${e.code} has no cap URN code: ${e.message}`);
  }
  return new CapUrnError(code, e.message);
}

const STRUCTURAL_KEYS = Object.freeze(['in', 'out', 'effect']);

/** A tag a parsed tag map holds, as written, for an error that names it. */
function writtenTag(key, constraint) {
  return new TaggedUrn('cap', { [key]: constraint }).toString().slice('cap:'.length);
}

function directionCode(side) {
  return side === 'in' ? ErrorCodes.INVALID_IN_SPEC : ErrorCodes.INVALID_OUT_SPEC;
}

/**
 * What a direction side says when its value is no media URN: a value that
 * does not even name the media prefix, in the validation rules' words, and one
 * that names it but does not parse, with the parser's reason.
 */
function directionError(side, value, error) {
  const noMediaPrefix = (error instanceof TaggedUrnError
      && (error.code === TaggedUrnErrorCodes.MISSING_PREFIX || error.code === TaggedUrnErrorCodes.EMPTY_PREFIX))
    || (error instanceof MediaUrnError && error.code === MediaUrnErrorCodes.INVALID_PREFIX);
  if (noMediaPrefix) {
    return new CapUrnError(directionCode(side),
      `Invalid '${side}' media URN: ${value}. Must start with 'media:' or be '*'`);
  }
  if (!(error instanceof TaggedUrnError) && !(error instanceof MediaUrnError)) {
    throw error;
  }
  return new CapUrnError(directionCode(side), `Invalid '${side}' media URN: ${value}: ${error.message}`);
}

/** A direction side's media URN, in canonical form. An empty value is refused. */
function directionMedia(side, value) {
  if (value === '') {
    throw new CapUrnError(directionCode(side), `Empty value for '${side}' tag is not allowed`);
  }
  try {
    return MediaUrn.fromString(value).toString();
  } catch (error) {
    throw directionError(side, value, error);
  }
}

/**
 * A direction spec given as text to a constructor or the builder: `*` is the
 * top media `media:`, as the marker is in parsing; anything else is a media
 * URN, in canonical form.
 */
function directionSpec(side, raw) {
  if (raw === '*') {
    return 'media:';
  }
  return directionMedia(side, raw);
}

/**
 * A direction tag as a cap's tag map holds it: missing, or the marker (`in`,
 * `in=*`), is `media:`; an exact value is that media URN in canonical form;
 * any other form is refused.
 */
function processDirectionTag(constraint, side) {
  if (constraint === undefined || Constraint.equals(constraint, Constraint.present())) {
    return 'media:';
  }
  const exact = Constraint.exactValue(constraint);
  if (exact !== null) {
    return directionMedia(side, exact);
  }
  throw new CapUrnError(directionCode(side),
    `Invalid '${side}' media URN: ${writtenTag(side, constraint)}. Must start with 'media:' or be '*'`);
}

/**
 * Functional category of a cap, derived from all four structural axes
 * (`in`, `out`, `effect`, and the remaining tags). The classification is **logical** —
 * the dispatch protocol does not branch on CapKind. Exposed so tools,
 * UIs, planners, and tests can reason about a cap's role without
 * re-deriving the rules.
 *
 * `media:void` is the **unit type** (no meaningful value). `media:`
 * is the **top type** (universal wildcard). With those anchors the
 * five kinds fall out:
 *
 *   IDENTITY   in=media:, out=media:, effect=none, no other tags  → A → A
 *   SOURCE     in=media:void, out!=void              → () → B
 *   SINK       in!=void,    out=media:void           → A → ()
 *   EFFECT     in=media:void, out=media:void         → () → ()
 *   TRANSFORM  anything else
 *
 * `cap:effect=none` is the categorical identity morphism.
 *
 * String values are snake_case to match other capdag enum
 * serializations on the wire.
 */
const CapKind = Object.freeze({
  IDENTITY: 'identity',
  SOURCE: 'source',
  SINK: 'sink',
  EFFECT: 'effect',
  TRANSFORM: 'transform',
});

const CapEffect = Object.freeze({
  DECLARED: 'declared',
  NONE: 'none',
  PATCH: 'patch',
  ANY: '?',
});

/**
 * The effect a cap's tag map writes: none is declared; the marker or `?effect`
 * is the unconstrained `?`; an exact declared, none or patch is that effect;
 * anything else is refused, named as written.
 */
function normalizeEffectValue(constraint) {
  if (constraint === undefined) return CapEffect.DECLARED;
  if (Constraint.equals(constraint, Constraint.present())
      || Constraint.equals(constraint, Constraint.unconstrained())) return CapEffect.ANY;
  const exact = Constraint.exactValue(constraint);
  if ([CapEffect.DECLARED, CapEffect.NONE, CapEffect.PATCH].includes(exact)) {
    return exact;
  }
  throw new CapUrnError(
    ErrorCodes.INVALID_EFFECT,
    `Unsupported effect '${writtenTag('effect', constraint)}'. Supported values are declared, none, patch, or explicit unconstrained ?effect/effect=*`
  );
}

/** An effect given as text to a constructor: declared, none, patch or ?. */
function parseEffect(effect) {
  if (Object.values(CapEffect).includes(effect)) {
    return effect;
  }
  throw new CapUrnError(ErrorCodes.INVALID_EFFECT,
    `Unsupported effect '${effect}'. Supported values are declared, none, patch, or ?`);
}

/**
 * The cap-tags as a tagged URN normalizes them, after refusing a structural
 * key: those are set with the direction specs and the effect.
 */
function capTags(tags) {
  for (const key of Object.keys(tags)) {
    const keyLower = key.toLowerCase();
    if (STRUCTURAL_KEYS.includes(keyLower)) {
      throw new CapUrnError(
        ErrorCodes.INVALID_TAG_FORMAT,
        `reserved structural key '${key}' must be passed as inSpec, outSpec or effect, not as a tag`
      );
    }
  }
  try {
    return new TaggedUrn('cap', tags);
  } catch (e) {
    throw capUrnErrorFromTaggedUrn(e);
  }
}

/**
 * A tagged URN as capdag's model takes it. Each program generated for
 * JavaScript runs in a WebAssembly instance of its own, so tagged-urn's model
 * value of a URN cannot pass here: this program makes its own, from the same
 * tags, with the same function of the same model.
 */
function modelUrn(urn) {
  const made = model.make(urn.prefix, urn.modelTags());
  if (made === null) {
    throw new Error(`capdag: the model refused ${urn.toString()}, whose keys are sorted`);
  }
  return made;
}

/**
 * The tagged URN one of this program's URN values stands for, such as what a
 * cap gives: read back with the same model's `parts`, and checked as every
 * tagged URN is made.
 */
function urnOfModel(made) {
  const [prefix, tags] = model.parts(made);
  return new TaggedUrn(prefix, Object.fromEntries(tags));
}

/** A media URN the model gave back for media URNs it was handed. */
function mediaOfModel(made) {
  return new MediaUrn(urnOfModel(made));
}

const MODEL_EFFECTS = Object.freeze({
  declared: Object.freeze({ kind: 'declared' }),
  none: Object.freeze({ kind: 'none' }),
  patch: Object.freeze({ kind: 'patch' }),
  '?': Object.freeze({ kind: 'unspecified' }),
});

class CapUrn {
  // Per-axis weights for cap-URN specificity. Two orders of
  // magnitude separate each axis to keep them in distinct digit
  // slots while folding into a single comparable integer.
  //   spec_C(c) = WEIGHT_OUT*spec_U(out) + WEIGHT_IN*spec_U(in) + spec_U(y)
  static WEIGHT_OUT = 10000;
  static WEIGHT_IN = 100;

  /**
   * Create a new CapUrn with direction specs.
   *
   * `inSpec` and `outSpec` are media URNs, normalized to canonical form; `*`
   * and `media:` are both the top media `media:`, as in parsing, and an empty
   * spec is refused. `effect` is declared, none, patch or `?`. The cap-tags
   * are constraints (tagged-urn's `Constraint`) and may not name `in`, `out`
   * or `effect`.
   *
   * @param {string} inSpec - Input media URN (e.g., "media:void")
   * @param {string} outSpec - Output media URN (e.g., "media:record")
   * @param {string} effect - Runtime media identity effect
   * @param {Object<string, Object>} tags - The cap-tags, as constraints
   */
  constructor(inSpec, outSpec, effect = CapEffect.DECLARED, tags = {}) {
    CapUrn._init(this, directionSpec('in', inSpec), directionSpec('out', outSpec), parseEffect(effect), tags);
  }

  /** A cap from parts already in canonical form: the direction specs as
   * media URNs the parser or a cap made, and a known effect. */
  static _fromCanonical(inSpec, outSpec, effect, tags) {
    const cap = Object.create(CapUrn.prototype);
    CapUrn._init(cap, inSpec, outSpec, effect, tags);
    return cap;
  }

  static _init(cap, inSpec, outSpec, effect, tags) {
    const other = capTags(tags);
    cap.inSpec = inSpec;
    cap.outSpec = outSpec;
    cap.effectValue = effect;
    cap.tags = Object.freeze({ ...other.tags });
    // The same cap on the proved model's side: its three URNs and its effect.
    // Admissibility, dispatch, acceptance, equivalence and specificity are
    // asked of it. Made here, from the same fields, and the cap is frozen, so
    // the two can never describe different caps; it is not enumerable, so it is
    // not part of what a cap serializes or compares as.
    const formal = {
      input: modelUrn(MediaUrn.fromString(cap.inSpec)._urn),
      output: modelUrn(MediaUrn.fromString(cap.outSpec)._urn),
      other: modelUrn(other),
      effect: MODEL_EFFECTS[cap.effectValue],
    };
    Object.defineProperty(cap, 'formal', { value: formal, enumerable: false });
    Object.defineProperty(cap, '_capTags', { value: other, enumerable: false });
    cap._validateAdmissible();
    Object.freeze(cap);
  }

  /**
   * Get the input media URN
   * @returns {string} The input media URN
   */
  getInSpec() {
    return this.inSpec;
  }

  /**
   * Get the output media URN
   * @returns {string} The output media URN
   */
  getOutSpec() {
    return this.outSpec;
  }

  /**
   * Get the canonical effect coordinate.
   * @returns {string}
   */
  getEffect() {
    return this.effectValue;
  }

  /**
   * Parse the in= spec into a MediaUrn.
   * @returns {MediaUrn} The input media URN
   * @throws {MediaUrnError} If the in spec is not a valid media URN
   */
  inMediaUrn() {
    return MediaUrn.fromString(this.inSpec);
  }

  /**
   * Parse the out= spec into a MediaUrn.
   * @returns {MediaUrn} The output media URN
   * @throws {MediaUrnError} If the out spec is not a valid media URN
   */
  outMediaUrn() {
    return MediaUrn.fromString(this.outSpec);
  }

  /**
   * Functional category of this cap, derived from all four axes:
   * `in`, `out`, `effect`, and the remaining y-axis tags.
   *
   * Identity requires top/top, no other tags, and explicit
   * `effect=none`.
   *
   * @returns {string} A {@link CapKind} value (snake_case string).
   * @throws {MediaUrnError} If either side is not a valid media URN
   *   (only happens on internally inconsistent state since
   *   construction validates both sides).
   */
  kind() {
    const inMedia = this.inMediaUrn();
    const outMedia = this.outMediaUrn();

    const inVoid = inMedia.isVoid();
    const outVoid = outMedia.isVoid();
    const inTop = inMedia.isTop();
    const outTop = outMedia.isTop();
    const noExtraTags = Object.keys(this.tags).length === 0;

    if (inTop && outTop && noExtraTags) {
      if (this.effectValue === CapEffect.NONE) return CapKind.IDENTITY;
    }
    if (inVoid && outVoid) return CapKind.EFFECT;
    if (inVoid) return CapKind.SOURCE;
    if (outVoid) return CapKind.SINK;
    return CapKind.TRANSFORM;
  }

  /**
   * Create a Cap URN from string representation
   * Format: cap:in="<media-urn>";out="<media-urn>";key1=value1;key2=value2;...
   *
   * A missing `in` or `out`, or the marker (`in`, `in=*`), is `media:`; an
   * exact value is a media URN; a quoted `in="*"` is the literal value `*`,
   * which is no media URN.
   *
   * Uses TaggedUrn for parsing to ensure consistent behavior across implementations.
   *
   * @param {string} s - The Cap URN string
   * @returns {CapUrn} The parsed Cap URN
   * @throws {CapUrnError} If parsing fails or direction specs are invalid
   */
  static fromString(s) {
    if (!s || typeof s !== 'string') {
      throw new CapUrnError(ErrorCodes.INVALID_FORMAT, 'Cap URN cannot be empty');
    }

    // Use TaggedUrn for parsing; the prefix is read from the parsed URN, where
    // it is case-insensitive (`CAP:` is `cap:`).
    let taggedUrn;
    try {
      taggedUrn = TaggedUrn.fromString(s);
    } catch (e) {
      throw capUrnErrorFromTaggedUrn(e);
    }

    if (taggedUrn.getPrefix() !== 'cap') {
      throw new CapUrnError(ErrorCodes.MISSING_CAP_PREFIX, "Cap identifier must start with 'cap:'");
    }
    return CapUrn.fromTags(taggedUrn.tags);
  }

  /**
   * Create a Cap URN from a tag map, as string parsing reads one: `in`, `out`
   * and `effect` are taken out of it and read exactly as fromString reads
   * them, and the rest are the cap-tags.
   *
   * @param {Object<string, Object>} tags - Every tag, as constraints
   * @returns {CapUrn}
   * @throws {CapUrnError} If a direction or the effect is refused
   */
  static fromTags(tags) {
    const rest = {};
    let inTag;
    let outTag;
    let effectTag;
    for (const [key, constraint] of Object.entries(tags)) {
      const keyLower = key.toLowerCase();
      if (keyLower === 'in') inTag = constraint;
      else if (keyLower === 'out') outTag = constraint;
      else if (keyLower === 'effect') effectTag = constraint;
      else rest[key] = constraint;
    }
    return CapUrn._fromCanonical(
      processDirectionTag(inTag, 'in'),
      processDirectionTag(outTag, 'out'),
      normalizeEffectValue(effectTag),
      rest
    );
  }

  /**
   * The canonical text: `cap:` and every tag sorted by key, `in`, `out` and
   * `effect` among them; `in` and `out` written only when they are not
   * `media:`, `effect` only when it is not `declared` (the unconstrained
   * effect is `?effect`); values quoted only when they must be.
   *
   * @returns {string} The canonical string representation
   */
  toString() {
    const allTags = { ...this.tags };
    if (this.inSpec !== 'media:') {
      allTags['in'] = Constraint.exact(this.inSpec);
    }
    if (this.outSpec !== 'media:') {
      allTags['out'] = Constraint.exact(this.outSpec);
    }
    if (this.effectValue === CapEffect.ANY) {
      allTags['effect'] = Constraint.unconstrained();
    } else if (this.effectValue !== CapEffect.DECLARED) {
      allTags['effect'] = Constraint.exact(this.effectValue);
    }
    return new TaggedUrn('cap', allTags).toString();
  }

  /**
   * The constraint this cap writes for the cap-tag `key`, or undefined when
   * it does not mention it. The direction and the effect are not cap-tags:
   * they are read with getInSpec, getOutSpec and getEffect.
   *
   * @param {string} key - The tag key
   * @returns {Object|undefined} The constraint
   */
  getTag(key) {
    return this.tags[key.toLowerCase()];
  }

  /**
   * The exact value this cap writes for the cap-tag `key` (`key=value`);
   * undefined when it does not mention the key or constrains it in another
   * form.
   *
   * @param {string} key
   * @returns {string|undefined}
   */
  exactValue(key) {
    const constraint = this.getTag(key);
    const exact = constraint === undefined ? null : Constraint.exactValue(constraint);
    return exact === null ? undefined : exact;
  }

  /**
   * Whether this cap writes the exact value `value` for the cap-tag `key`
   * (`key=value`). Key is normalized to lowercase; value comparison is
   * case-sensitive.
   *
   * @param {string} key - The tag key
   * @param {string} value - The value
   * @returns {boolean}
   */
  hasTag(key, value) {
    return this.exactValue(key) === value;
  }

  /**
   * Whether the cap-tag `tagName` is present as a marker (written as just the
   * key). Example: cap:constrained;... has marker tag "constrained".
   *
   * @param {string} tagName - The marker key
   * @returns {boolean}
   */
  hasMarkerTag(tagName) {
    return Constraint.equals(this.getTag(tagName), Constraint.present());
  }

  /**
   * Add or replace a cap-tag. The key must be an identifier; the constraint
   * one a URN can write; a structural key (`in`, `out`, `effect`) is refused
   * — those change with withInSpec, withOutSpec and withEffect.
   *
   * @param {string} key - The tag key
   * @param {Object} constraint - The constraint (tagged-urn's Constraint)
   * @returns {CapUrn}
   */
  withTag(key, constraint) {
    return CapUrn._fromCanonical(this.inSpec, this.outSpec, this.effectValue,
      { ...this.tags, [key.toLowerCase()]: constraint });
  }

  /**
   * Create a new cap URN with a different input spec
   *
   * @param {string} inSpec - The new input spec ID
   * @returns {CapUrn} A new CapUrn instance with the updated inSpec
   */
  withInSpec(inSpec) {
    return CapUrn._fromCanonical(directionSpec('in', inSpec), this.outSpec, this.effectValue, this.tags);
  }

  /**
   * Create a new cap URN with a different output spec
   *
   * @param {string} outSpec - The new output media URN
   * @returns {CapUrn} A new CapUrn instance with the updated outSpec
   */
  withOutSpec(outSpec) {
    return CapUrn._fromCanonical(this.inSpec, directionSpec('out', outSpec), this.effectValue, this.tags);
  }

  /**
   * Create a new cap URN with a different effect coordinate.
   *
   * @param {string} effect - declared, none, patch or ?
   * @returns {CapUrn}
   */
  withEffect(effect) {
    return CapUrn._fromCanonical(this.inSpec, this.outSpec, parseEffect(effect), this.tags);
  }

  /**
   * Create a new cap URN with a tag removed
   * Key is normalized to lowercase for case-insensitive removal
   * Reserved structural coordinates must be changed through dedicated accessors.
   *
   * @param {string} key - The tag key to remove
   * @returns {CapUrn} A new CapUrn instance with the tag removed
   */
  withoutTag(key) {
    const keyLower = key.toLowerCase();
    if (STRUCTURAL_KEYS.includes(keyLower)) {
      throw new CapUrnError(
        ErrorCodes.INVALID_TAG_FORMAT,
        `Reserved structural key '${keyLower}' cannot be removed via withoutTag()`
      );
    }
    const newTags = { ...this.tags };
    delete newTags[keyLower];
    return CapUrn._fromCanonical(this.inSpec, this.outSpec, this.effectValue, newTags);
  }

  /**
   * Whether `cap` fits this cap read as a PATTERN over caps — what a search
   * asks: `cap`'s input is within this pattern's, its output is within the
   * pattern's — everything it gives is of the type the pattern names, its
   * declared output read complete — its effect is the pattern's (a pattern's
   * `?effect` fits any), and its cap-tags — complete: a cap has the tags it
   * has — satisfy the pattern's. `cap:out="media:ext=pdf"` fits caps giving
   * `media:ext=pdf` or `media:document;ext=pdf`, and not one giving `media:`,
   * which gives a thing with no tags.
   *
   * An output the pattern leaves open asks nothing. `cap:candle` fits every
   * cap tagged `candle`, whatever it gives.
   *
   * Decided by the proved model (CapDAG.Exec.accepts, which is CapDAG.fits).
   * For a question no cap URN can spell — "what gives this, whatever it
   * takes" — ask a CapQuery.
   *
   * @param {CapUrn} cap - The cap to test against this pattern
   * @returns {boolean} Whether the cap fits
   */
  accepts(cap) {
    if (!cap) {
      return true;
    }
    return model.accepts(this.formal, cap.formal);
  }

  /**
   * Whether this cap fits `pattern`: `pattern.accepts(this)`.
   *
   * @param {CapUrn} pattern
   * @returns {boolean}
   */
  conformsTo(pattern) {
    return pattern.accepts(this);
  }

  /**
   * Calculate specificity score for cap matching.
   *
   * Weighted sum of the per-tag truth-table score across the three
   * axes (`out`, `in`, `y`):
   *
   *   spec_C(c) = WEIGHT_OUT * spec_U(c.out)
   *             + WEIGHT_IN  * spec_U(c.in)
   *             +              spec_U(c.y)
   *
   * Per-tag score, by what the tag allows:
   *
   *   absence and every value                 `?x`                      -> 0
   *   absence and some values, not every one  `x?=v`, `x?=a|b`, `x=a|!` -> 1
   *   every value                             `x` (`x=*`)               -> 2
   *   two or more values, not every value     `x!=v`, `x=a|b`           -> 3
   *   exactly one value                       `x=v`                     -> 4
   *   only absence                            `!x`                      -> 5
   *
   * The lexicographic priority `(out, in, y)` reflects the routing
   * intent: producing different things is the largest semantic
   * difference between two caps; consuming different things is next;
   * descriptive y-axis metadata is last.
   *
   * @returns {number} The specificity score
   */
  specificity() {
    // Computed by the proved model (CapDAG.Exec.specificity).
    return Number(model.specificity(this.formal));
  }

  /**
   * Check if this cap is more specific than another
   *
   * @param {CapUrn} other - The other cap to compare with
   * @returns {boolean} Whether this cap is more specific
   */
  isMoreSpecificThan(other) {
    if (!other) {
      return true;
    }

    return this.specificity() > other.specificity();
  }

  /**
   * The same cap with `key` made unconstrained where it constrains it: `in`
   * or `out` becomes `media:`, `effect` the unconstrained `?`, and a cap-tag
   * it has a marker (present).
   *
   * @param {string} key - The tag key
   * @returns {CapUrn}
   */
  withWildcardTag(key) {
    const keyLower = key.toLowerCase();
    if (keyLower === 'in') {
      return CapUrn._fromCanonical('media:', this.outSpec, this.effectValue, this.tags);
    }
    if (keyLower === 'out') {
      return CapUrn._fromCanonical(this.inSpec, 'media:', this.effectValue, this.tags);
    }
    if (keyLower === 'effect') {
      return CapUrn._fromCanonical(this.inSpec, this.outSpec, CapEffect.ANY, this.tags);
    }
    if (Object.prototype.hasOwnProperty.call(this.tags, keyLower)) {
      return this.withTag(keyLower, Constraint.present());
    }
    return this;
  }

  /**
   * Create a new cap with only specified tags
   * Always preserves inSpec, outSpec, and effect.
   *
   * @param {string[]} keys - Array of tag keys to include
   * @returns {CapUrn} A new CapUrn instance with only the specified tags (plus in/out)
   */
  subset(keys) {
    const newTags = {};
    for (const key of keys) {
      const normalizedKey = key.toLowerCase();
      if (Object.prototype.hasOwnProperty.call(this.tags, normalizedKey)) {
        newTags[normalizedKey] = this.tags[normalizedKey];
      }
    }
    return CapUrn._fromCanonical(this.inSpec, this.outSpec, this.effectValue, newTags);
  }

  /**
   * Merge with another cap (other takes precedence for conflicts)
   * Structural coordinates are taken from other.
   *
   * @param {CapUrn} other - The cap to merge with
   * @returns {CapUrn} A new CapUrn instance with merged tags
   */
  merge(other) {
    const newTags = { ...this.tags, ...other.tags };
    return CapUrn._fromCanonical(other.inSpec, other.outSpec, other.effectValue, newTags);
  }

  /**
   * Check if two cap URNs are comparable (on the same specialization chain).
   * isComparable(other) ≡ accepts(other) || other.accepts(this)
   * @param {CapUrn} other
   * @returns {boolean}
   */
  isComparable(other) {
    return model.comparable(this.formal, other.formal);
  }

  /**
   * Check if two cap URNs are equivalent in the order-theoretic sense.
   * Two URNs are equivalent if each accepts (subsumes) the other.
   * isEquivalent(other) ≡ accepts(other) && other.accepts(this)
   * @param {CapUrn} other
   * @returns {boolean}
   */
  isEquivalent(other) {
    return model.equivalent(this.formal, other.formal);
  }

  /**
   * Check if this cap URN is equal to another
   * Compares direction specs (in/out) and tags
   *
   * @param {CapUrn} other - The other cap URN to compare with
   * @returns {boolean} Whether the cap URNs are equal
   */
  equals(other) {
    if (!other || !(other instanceof CapUrn)) {
      return false;
    }

    // Compare direction specs
    if (this.inSpec !== other.inSpec || this.outSpec !== other.outSpec || this.effectValue !== other.effectValue) {
      return false;
    }

    // Compare tags
    const thisKeys = Object.keys(this.tags).sort();
    const otherKeys = Object.keys(other.tags).sort();

    if (thisKeys.length !== otherKeys.length) {
      return false;
    }

    for (let i = 0; i < thisKeys.length; i++) {
      if (thisKeys[i] !== otherKeys[i]) {
        return false;
      }
      if (!Constraint.equals(this.tags[thisKeys[i]], other.tags[otherKeys[i]])) {
        return false;
      }
    }

    return true;
  }

  /**
   * Get a hash string for this cap URN
   * Two equivalent cap URNs will have the same hash
   *
   * @returns {string} A hash of the canonical string representation
   */
  hash() {
    // Simple hash function for the canonical string
    const canonical = this.toString();
    let hash = 0;
    for (let i = 0; i < canonical.length; i++) {
      const char = canonical.charCodeAt(i);
      hash = ((hash << 5) - hash) + char;
      hash = hash & hash; // Convert to 32-bit integer
    }
    return hash.toString(16);
  }

  /**
   * Whether this candidate SERVES `request` — the predicate routing and
   * dispatch act on.
   *
   * The request is a call: it sends what its input says and asks for its
   * output. The candidate takes at least what the call sends; what it gives
   * for that is inside what the call asks for; it has the effect asked for
   * unless the call says `?effect`; and it has the cap-tags asked for — its own
   * tags being complete, so a request for `!x` is served by a candidate that
   * does not mention `x`, and a candidate may carry tags the request does not
   * ask about.
   *
   * What the candidate gives is what its effect says: a declared output, read
   * complete — what it does not mention, the candidate does not give — or, for
   * effect=none and effect=patch, what the call sends with the effect applied.
   * A call always says what it sends: one whose input is `media:` (or omitted)
   * sends anything, and only a candidate that takes anything serves it.
   *
   * This is a guarantee. What only could serve does not; see mayDispatch and
   * CapQuery.grade. Decided by the proved model (CapDAG.Exec.dispatch, which is
   * CapDAG.serves). Not symmetric.
   *
   * @param {CapUrn} request
   * @returns {boolean}
   */
  isDispatchable(request) {
    return model.dispatch(this.formal, request.formal);
  }

  /**
   * Whether this concrete cap specializes the abstract cap `abstractCap`: the
   * widest input both take holds something, and this cap serves the abstract
   * cap read as a call on that input, with the abstract cap's output and tags
   * and any effect. So a pass-through or a patch converter specializes an
   * umbrella over the converters of its kind, and a cap that shares no input
   * with the umbrella does not. Decided by the proved model
   * (CapDAG.Exec.specializes, which is CapDAG.specializes).
   *
   * @param {CapUrn} abstractCap
   * @returns {boolean}
   */
  specializes(abstractCap) {
    return model.specializes(abstractCap.formal, this.formal);
  }

  /**
   * The position in `candidates` of the cap the proved ranking chooses to
   * serve `request` (CapDAG.Exec.select): among the candidates that serve it,
   * the one whose ranking key is least, and of equal keys the first.
   *
   * @param {CapUrn[]} candidates - in registration order
   * @param {CapUrn} request
   * @returns {number|null} null when none serves it
   */
  static select(candidates, request) {
    const chosen = model.select(candidates.map(c => c.formal), request.formal);
    if (chosen === null) {
      return null;
    }
    // The model returns the cap it chose; it is the first candidate that
    // serves the request with the chosen cap's key, since the model keeps the
    // first of equal keys.
    const key = model.rankingKey(chosen, request.formal);
    const index = candidates.findIndex(c =>
      c.isDispatchable(request) && compareRankingKeys(c.rankingKey(request), key) === 0);
    if (index === -1) {
      throw new Error(`capdag: the model chose a cap to serve ${request.toString()} that is none of the candidates`);
    }
    return index;
  }

  /**
   * This candidate's key in the proved ranking for `request`
   * (CapDAG.Exec.rankingKey): the smaller key ranks first.
   *
   * @param {CapUrn} request
   * @returns {[bigint, bigint]}
   */
  rankingKey(request) {
    return model.rankingKey(this.formal, request.formal);
  }

  /**
   * Whether this candidate COULD serve `request`: not guaranteed, not
   * excluded. For exploring what the fabric might do — never for routing a
   * call, which must be served.
   *
   * @param {CapUrn} request
   * @returns {boolean}
   */
  mayDispatch(request) {
    return model.mayDispatch(this.formal, request.formal);
  }

  /**
   * Whether what this cap gives, `next` takes: the edge of a route.
   *
   * @param {CapUrn} next
   * @returns {boolean}
   */
  flowsInto(next) {
    return model.flows(this.formal, next.formal);
  }

  /**
   * Whether what this cap gives COULD be something `next` takes: an edge a
   * search may explore and a run has to check.
   *
   * @param {CapUrn} next
   * @returns {boolean}
   */
  mayFlowInto(next) {
    return model.mayFlow(this.formal, next.formal);
  }

  /**
   * Infer the runtime output media for a concrete runtime input.
   *
   * @param {MediaUrn} runtimeInput
   * @returns {MediaUrn}
   */
  inferRuntimeOutputMedia(runtimeInput) {
    const declaredIn = this.inMediaUrn();
    const declaredOut = this.outMediaUrn();

    // A runtime media URN is the media of a value that exists, so it is read
    // complete: it SATISFIES the declared type, or does not.
    if (!runtimeInput.satisfies(declaredIn)) {
      throw new CapUrnError(
        ErrorCodes.INVALID_EFFECT_APPLICATION,
        `Runtime input '${runtimeInput}' does not conform to declared input '${declaredIn}'`
      );
    }

    if (this.effectValue === CapEffect.ANY) {
      throw new CapUrnError(
        ErrorCodes.INVALID_EFFECT_APPLICATION,
        'Cannot infer runtime output for an unconstrained effect request'
      );
    }
    // What the cap gives for it is the proved model's (CapDAG.Exec.capGives,
    // which is Cap.gives): its declared output, the input itself, or the input
    // with the keys the declared input and output disagree on set to the output's.
    const given = model.capGives(this.formal, modelUrn(runtimeInput._urn));
    const runtimeOut = new MediaUrn(urnOfModel(given));

    if (!runtimeOut.satisfies(declaredOut)) {
      throw new CapUrnError(
        ErrorCodes.INVALID_EFFECT_APPLICATION,
        `Inferred runtime output '${runtimeOut}' does not conform to declared output '${declaredOut}'`
      );
    }
    return runtimeOut;
  }

  /**
   * What a need on what this cap gives asks of what it is sent: the widest
   * type inside the cap's input whose things the cap gives inside `need`, or
   * null when nothing it is sent could be. A declared cap gives its output
   * whatever it is sent, so it asks its input when its output is inside
   * `need`; an effect=none cap asks its input met with `need`; a patch asks its
   * input met with `need` at every key it does not write, when what it writes
   * is inside `need`. Computed by the proved model (CapDAG.Exec.capRequires,
   * which is Cap.requires, sound and widest).
   * @param {MediaUrn} need
   * @returns {MediaUrn|null}
   */
  requires(need) {
    const required = model.capRequires(this.formal, modelUrn(need._urn));
    return required === null ? null : mediaOfModel(required);
  }

  /**
   * THE effect-audit predicate: does an actually-emitted runtime output keep
   * this cap's effect contract for the given runtime input? Every check of
   * "did the cap emit what its effect promised" goes through this, so the
   * contract has exactly one definition — the proved model's
   * (CapDAG.Exec.audit, which is Cap.audits). Both media are those of values
   * that exist, read complete:
   * - effect=declared promises its declared out=, read complete — what it
   *   does not mention, the cap does not give — so the emission must be
   *   inside it, read complete: a cap declaring out=media:record may emit
   *   media:record, and not media:enc=utf8;fmt=json;record.
   * - effect=none / effect=patch give exactly what their effect makes of the
   *   input (inferRuntimeOutputMedia), so the emission must be that.
   *
   * Throws (rather than returning false) when the input itself is wrong:
   * the runtime input does not conform to the declared input, the effect is
   * the unconstrained request form (?effect), or the URN state is internally
   * inconsistent — those are upstream contract breaks, not emission
   * mismatches.
   *
   * @param {MediaUrn} runtimeInput
   * @param {MediaUrn} runtimeOutput
   * @returns {boolean}
   */
  isConformantRuntimeOutput(runtimeInput, runtimeOutput) {
    if (this.effectValue === CapEffect.ANY) {
      throw new CapUrnError(
        ErrorCodes.INVALID_EFFECT_APPLICATION,
        'Cannot audit an emission against an unconstrained effect request'
      );
    }
    this.inferRuntimeOutputMedia(runtimeInput);
    return model.audit(this.formal, modelUrn(runtimeInput._urn), modelUrn(runtimeOutput._urn));
  }

  /**
   * Refuse a cap that cannot be declared, as the model decides (`Cap.illegal`):
   * the bare top form, and an `effect=none` cap whose input is not inside its output.
   */
  _validateAdmissible() {
    const illegal = model.capIllegal(this.formal);
    if (illegal === null) {
      return;
    }
    switch (illegal.kind) {
      case 'bareTop':
        throw new CapUrnError(
          ErrorCodes.ILLEGAL_DECLARATION,
          'illegal bare top cap; use cap:effect=none for identity, or declare a non-vacuous input/output/effect/tag'
        );
      case 'noneNotInside':
        throw new CapUrnError(
          ErrorCodes.ILLEGAL_DECLARATION,
          `effect=none requires declared input '${this.inSpec}' to conform to declared output '${this.outSpec}'`
        );
      default:
        throw new Error(`the model named a reason a cap is illegal that this mirror does not know: ${JSON.stringify(illegal)}`);
    }
  }
}

/**
 * Cap URN Builder for fluent construction
 */
class CapUrnBuilder {
  constructor() {
    this._inSpec = null;
    this._outSpec = null;
    this._effect = CapEffect.DECLARED;
    this._tags = {};
  }

  /**
   * Set the input media URN (required)
   *
   * @param {string} spec - The input media URN
   * @returns {CapUrnBuilder} This builder instance for chaining
   */
  inSpec(spec) {
    this._inSpec = spec;
    return this;
  }

  /**
   * Set the output media URN (required)
   *
   * @param {string} spec - The output media URN
   * @returns {CapUrnBuilder} This builder instance for chaining
   */
  outSpec(spec) {
    this._outSpec = spec;
    return this;
  }

  /**
   * Set the effect coordinate: declared, none, patch or ?.
   *
   * @param {string} effect
   * @returns {CapUrnBuilder}
   */
  effect(effect) {
    this._effect = parseEffect(effect);
    return this;
  }

  /**
   * Add a cap-tag of any form (tagged-urn's Constraint), its key normalized
   * to lowercase. The key is checked, with the constraint, when the cap is
   * built; a structural key (`in`, `out`, `effect`) is set with inSpec,
   * outSpec or effect instead.
   *
   * @param {string} key
   * @param {Object} constraint
   * @returns {CapUrnBuilder}
   */
  constraint(key, constraint) {
    const keyLower = key.toLowerCase();
    if (STRUCTURAL_KEYS.includes(keyLower)) {
      throw new CapUrnError(
        ErrorCodes.INVALID_TAG_FORMAT,
        `CapUrnBuilder cannot set reserved structural key '${keyLower}'; use inSpec/outSpec/effect`
      );
    }
    this._tags[keyLower] = constraint;
    return this;
  }

  /**
   * Add a cap-tag with the exact value `value`, taken literally.
   *
   * @param {string} key
   * @param {string} value
   * @returns {CapUrnBuilder}
   */
  tag(key, value) {
    return this.constraint(key, Constraint.exact(value));
  }

  /**
   * Add a cap-tag as a marker (written as just the key).
   *
   * @param {string} key
   * @returns {CapUrnBuilder}
   */
  marker(key) {
    return this.constraint(key, Constraint.present());
  }

  /**
   * Build the final CapUrn
   *
   * @returns {CapUrn} A new CapUrn instance
   * @throws {CapUrnError} If inSpec or outSpec are not set, or the cap is refused
   */
  build() {
    if (this._inSpec === null) {
      throw new CapUrnError(ErrorCodes.MISSING_IN_SPEC, "Cap URN requires 'in' tag");
    }
    if (this._outSpec === null) {
      throw new CapUrnError(ErrorCodes.MISSING_OUT_SPEC, "Cap URN requires 'out' tag");
    }
    return new CapUrn(this._inSpec, this._outSpec, this._effect, this._tags);
  }
}

/**
 * How a registered cap answers a CapQuery.
 *
 * - EXACT: guaranteed, and exactly what was asked on every side that was asked.
 * - GUARANTEED: whatever the cap takes and gives, it is what was asked.
 * - POSSIBLE: not guaranteed and not excluded — only running it tells. For
 *   exploring; a call is never routed on it.
 * - NONE: excluded.
 */
const MatchGrade = Object.freeze({
  EXACT: 'exact',
  GUARANTEED: 'guaranteed',
  POSSIBLE: 'possible',
  NONE: 'none',
});

/** Whether routing may act on a grade. */
function gradeIsGuaranteed(grade) {
  return grade === MatchGrade.EXACT || grade === MatchGrade.GUARANTEED;
}

/** The cap-tag pattern a query asks for: `cap:` with these tags, as constraints (none asks for none). */
function queryTagPattern(tags) {
  return modelUrn(new TaggedUrn('cap', { ...(tags || {}) }));
}

/**
 * A question about caps.
 *
 * A request is not a cap. A cap takes this and gives that; a request is a
 * QUESTION about caps. A call always says what it sends, but a search may leave
 * a side unasked: "what gives me this file, whatever it takes?", "what can this
 * input become?". Those are not cap URNs with `media:` on a side — `media:` is
 * the type "anything", a claim about every input — they are queries with that
 * side unknown.
 *
 * A query asks of what a cap GIVES for what is sent: a declared output, read
 * complete — what it does not mention, the cap does not give — or, for an
 * effect=none or effect=patch cap, what it was sent with its effect applied.
 *
 * A cap URN read as a typed call or as a pattern is one (fromCall, fromPattern)
 * — which is what CapUrn.isDispatchable and CapUrn.accepts ask — and so are the
 * questions no cap URN can spell (producing, consuming, between). Every answer
 * is decided by the proved model (formal/CapDAG/Query.lean).
 */
class CapQuery {
  constructor(formal, asked) {
    Object.defineProperty(this, 'formal', { value: formal, enumerable: false });
    this.asked = asked;
    Object.freeze(this);
  }

  toString() {
    return this.asked;
  }

  /**
   * The cap URN `call`, read as a typed call: it sends what its input says —
   * `media:`, if it says nothing, is anything — and asks for its output, tags
   * and effect.
   */
  static fromCall(call) {
    return new CapQuery(model.queryOfCall(call.formal), `call ${call}`);
  }

  /** The cap URN `pattern`, read as a pattern over caps: an output it leaves open is not established. */
  static fromPattern(pattern) {
    return new CapQuery(model.queryOfPattern(pattern.formal), `pattern ${pattern}`);
  }

  /** Caps that GIVE `output`, whatever they take, with the cap-tags `tags` asks for. */
  static producing(output, tags) {
    return new CapQuery(
      model.queryProducing(modelUrn(output._urn), queryTagPattern(tags)),
      `anything giving ${output}`);
  }

  /** Caps that TAKE `input`, whatever they give: what this input can become in one step. */
  static consuming(input, tags) {
    return new CapQuery(
      model.queryConsuming(modelUrn(input._urn), queryTagPattern(tags)),
      `anything taking ${input}`);
  }

  /** Caps that take `input` and give `output`: nothing unknown. */
  static between(input, output, tags) {
    return new CapQuery(
      model.queryBetween(modelUrn(input._urn), modelUrn(output._urn), queryTagPattern(tags)),
      `anything taking ${input} and giving ${output}`);
  }

  /** Whether `cap` is guaranteed to be what is asked. */
  admits(cap) {
    return model.queryAdmits(this.formal, cap.formal);
  }

  /** Whether `cap` could be what is asked. */
  mayAdmit(cap) {
    return model.queryMayAdmit(this.formal, cap.formal);
  }

  /** How `cap` answers: one of MatchGrade. */
  grade(cap) {
    const answer = model.queryGrade(this.formal, cap.formal);
    const grade = { exact: MatchGrade.EXACT, guaranteed: MatchGrade.GUARANTEED, possible: MatchGrade.POSSIBLE, none: MatchGrade.NONE }[answer.kind];
    if (grade === undefined) {
      throw new Error(`capdag: the model answered with a grade this mirror does not know: ${JSON.stringify(answer)}`);
    }
    return grade;
  }
}

/**
 * Orders two ranking keys as the model does: by their first part, then by
 * their second.
 *
 * @param {[bigint, bigint]} a
 * @param {[bigint, bigint]} b
 * @returns {number} negative when a ranks first, zero when equal
 */
function compareRankingKeys(a, b) {
  if (a[0] !== b[0]) return a[0] < b[0] ? -1 : 1;
  if (a[1] !== b[1]) return a[1] < b[1] ? -1 : 1;
  return 0;
}

/**
 * Choosing among registered caps for a request, as the proved ranking does
 * (CapDAG.Exec.select): only the caps that serve the request
 * (CapUrn.isDispatchable) are considered, the one whose specificity is closest
 * to the request's ranks first (an exact match, then the nearest refinement,
 * then the nearest fallback), and of caps that rank alike the first registered
 * comes first. `caps` is in registration order.
 */
class CapMatcher {
  /**
   * The cap the ranking chooses to serve `request` (CapUrn.select).
   *
   * @param {CapUrn[]} caps - Registered caps, in registration order
   * @param {CapUrn} request - The request to serve
   * @returns {CapUrn|null} null when no cap serves it
   */
  static findBestMatch(caps, request) {
    const index = CapUrn.select(caps, request);
    return index === null ? null : caps[index];
  }

  /**
   * Every cap that serves `request`, in ranking order: the one findBestMatch
   * chooses first, and caps that rank alike in registration order.
   *
   * @param {CapUrn[]} caps - Registered caps, in registration order
   * @param {CapUrn} request - The request to serve
   * @returns {CapUrn[]}
   */
  static findAllMatches(caps, request) {
    const ranked = caps
      .filter(cap => cap.isDispatchable(request))
      .map(cap => ({ cap, key: cap.rankingKey(request) }));
    // Array.prototype.sort is stable, so caps of equal key keep their
    // registration order.
    ranked.sort((a, b) => compareRankingKeys(a.key, b.key));
    return ranked.map(entry => entry.cap);
  }

  /**
   * Whether two cap sets overlap: some cap of one is comparable with some cap
   * of the other (CapUrn.isComparable).
   *
   * @param {CapUrn[]} caps1 - First set of caps
   * @param {CapUrn[]} caps2 - Second set of caps
   * @returns {boolean}
   */
  static areCompatible(caps1, caps2) {
    return caps1.some(c1 => caps2.some(c2 => c1.isComparable(c2)));
  }
}

// ============================================================================
// MEDIA DEFINITION PARSING
// ============================================================================

/**
 * MediaDef error types
 */
class MediaDefError extends Error {
  /**
   * @param {number} code - One of MediaDefErrorCodes
   * @param {string} message
   * @param {{mediaUrn?: string, shape?: string}} [about] - The media URN the
   *   error is about and, for UNRESOLVABLE_MEDIA_URN, the shape of its base
   *   that has no definition
   */
  constructor(code, message, about = {}) {
    super(message);
    this.name = 'MediaDefError';
    this.code = code;
    if (about.mediaUrn !== undefined) this.mediaUrn = about.mediaUrn;
    if (about.shape !== undefined) this.shape = about.shape;
  }
}

const MediaDefErrorCodes = {
  /** No definition is held of a shape of the URN's base (`shape` names it). */
  UNRESOLVABLE_MEDIA_URN: 1,
  DUPLICATE_MEDIA_URN: 2,
  /** The media URN does not parse. */
  MALFORMED_MEDIA_URN: 3
};

// ============================================================================
// BUILT-IN SPEC IDS AND DEFINITIONS
// ============================================================================

/**
 * Well-known built-in media URN constants
 * These media URNs are implicitly available and do not need to be declared in mediaDefs
 *
 * Cardinality and Structure use orthogonal marker tags:
 * - `list` marker: presence = list/array, absence = scalar (default)
 * - `record` marker: presence = has internal fields, absence = opaque (default)
 *
 * Examples:
 * - `media:document;ext=pdf` → scalar, opaque (no markers)
 * - `media:enc=utf8;list` → list, opaque (has list marker)
 * - `media:enc=utf8;fmt=json;record` → scalar, record (has record marker)
 * - `media:enc=utf8;fmt=json;list;record` → list of records (has both markers)
 */

// Primitive types - URNs must match base.toml definitions
// Media URN for void (no input/output) - no coercion tags
const MEDIA_VOID = 'media:void';
// Media URN for string type — any UTF-8 string (enc=utf8): prose, code, markup or a
// textual serialization alike. Scalar by default (no list marker).
const MEDIA_STRING = 'media:enc=utf8';
// Media URN for prose — UTF-8 text written to be read. What a cap that reads
// text as language (summarizing, classifying, embedding, prompting a model) takes;
// every prose file type, document page, digitized text and image description
// conforms to it, and source code, markup and serialized data do not.
const MEDIA_PLAIN_TEXT = 'media:enc=utf8;text=prose';
// Media URN for integer type — numeric (math ops valid), scalar by default
const MEDIA_INTEGER = 'media:integer;numeric';
// Media URN for number type — numeric, scalar by default
const MEDIA_NUMBER = 'media:numeric';
// Media URN for boolean type - uses "bool" not "boolean" per base.toml
const MEDIA_BOOLEAN = 'media:bool';
// Media URN for a generic record/object type - has internal key-value structure,
// no content-format claim. Use MEDIA_JSON for JSON-serialized objects.
const MEDIA_OBJECT = 'media:record';
// Media URN for the top type - the most general media type (no constraints)
const MEDIA_IDENTITY = 'media:';

// List types - URNs must match base.toml definitions
// Media URN for generic list type
const MEDIA_LIST = 'media:list';
// Media URN for string list type — bare UTF-8 text with list marker
const MEDIA_STRING_LIST = 'media:enc=utf8;list';
// Media URN for integer list type — numeric with list marker
const MEDIA_INTEGER_LIST = 'media:integer;list;numeric';
// Media URN for number list type — numeric with list marker
const MEDIA_NUMBER_LIST = 'media:list;numeric';
// Media URN for boolean list type - uses "bool" with list marker
const MEDIA_BOOLEAN_LIST = 'media:bool;list';
// Media URN for object list type - list of records (no content-format claim).
// Use a specific format like JSON array for serialized object lists.
const MEDIA_OBJECT_LIST = 'media:list;record';

// Semantic media types for specialized content
// Media URN for PNG image data
const MEDIA_PNG = 'media:ext=png;image';
// Media URN for JPEG image data
const MEDIA_JPEG = 'media:ext=jpeg;image';
// Media URN for GIF image data
const MEDIA_GIF = 'media:ext=gif;image';
// Media URN for BMP image data
const MEDIA_BMP = 'media:ext=bmp;image';
// Media URN for TIFF image data
const MEDIA_TIFF = 'media:ext=tiff;image';
// Media URN for WebP image data
const MEDIA_WEBP = 'media:ext=webp;image';
// The mediums. Each is the type every format of that medium conforms to
// (`media:ext=png;image` is a `media:image`), and what an abstract cap over
// per-format caps declares.
// Media URN for an image in any format (png, jpeg, webp, etc.)
const MEDIA_IMAGE = 'media:image';
// Media URN for audio in any format (wav, mp3, flac, raw frames, etc.)
const MEDIA_AUDIO = 'media:audio';
// Media URN for a document in any format (pdf, docx, epub, etc.)
const MEDIA_DOCUMENT = 'media:document';
// Media URN for MP3 audio data
const MEDIA_MP3 = 'media:audio;ext=mp3';
// Media URN for WAV audio data
const MEDIA_WAV = 'media:audio;ext=wav';
// Media URN for FLAC audio data
const MEDIA_FLAC = 'media:audio;ext=flac';
// Media URN for OGG audio data
const MEDIA_OGG = 'media:audio;ext=ogg';
// Media URN for AAC audio data
const MEDIA_AAC = 'media:audio;ext=aac';
// Media URN for M4A audio data
const MEDIA_M4A = 'media:audio;ext=m4a';
// Media URN for AIFF audio data
const MEDIA_AIFF = 'media:audio;ext=aiff';
// Media URN for Opus audio data
const MEDIA_OPUS = 'media:audio;ext=opus';
// Media URN for a video in any container (mp4, webm, mov, etc.)
const MEDIA_VIDEO = 'media:video';
// Media URN for MP4 video data
const MEDIA_MP4 = 'media:ext=mp4;video';
// Media URN for MOV video data
const MEDIA_MOV = 'media:ext=mov;video';
// Media URN for WebM video data
const MEDIA_WEBM = 'media:ext=webm;video';
// Media URN for MKV video data
const MEDIA_MKV = 'media:ext=mkv;video';

// Semantic AI input types - distinguished by their purpose/context
// Media URN for audio input containing speech for transcription (Whisper)

// Document types (PRIMARY naming - type IS the format)
// Media URN for PDF documents
const MEDIA_PDF = 'media:document;ext=pdf';
// Media URN for EPUB documents
const MEDIA_EPUB = 'media:document;ext=epub';

// Text format types (PRIMARY naming - type IS the format)
// Media URN for Markdown text
const MEDIA_MD = 'media:enc=utf8;ext=md;text=prose';
// Media URN for a .txt file of prose, the kind the extension presumes
const MEDIA_TXT = 'media:enc=utf8;ext=txt;text=prose';
// Media URN for reStructuredText
const MEDIA_RST = 'media:enc=utf8;ext=rst;text=prose';
// Media URN for log files
const MEDIA_LOG = 'media:enc=utf8;ext=log;text=prose';
// Media URN for HTML documents
const MEDIA_HTML = 'media:enc=utf8;ext=html';
// Media URN for XML documents
const MEDIA_XML = 'media:enc=utf8;ext=xml';
// Media URN for JSON data - has record marker (structured key-value)
const MEDIA_JSON = 'media:enc=utf8;fmt=json;record';
// Media URN for JSON with schema constraint (input for structured queries)
const MEDIA_JSON_SCHEMA = 'media:enc=utf8;fmt=json;json-schema;record';
// Media URN for YAML data - has record marker (structured key-value)
const MEDIA_YAML = 'media:enc=utf8;fmt=yaml;record';

// Format-specific variants for JSON, YAML, CSV
const MEDIA_JSON_VALUE = 'media:enc=utf8;fmt=json';
const MEDIA_JSON_RECORD = 'media:enc=utf8;fmt=json;record';
const MEDIA_JSON_LIST = 'media:enc=utf8;fmt=json;list';
const MEDIA_JSON_LIST_RECORD = 'media:enc=utf8;fmt=json;list;record';
const MEDIA_YAML_VALUE = 'media:enc=utf8;fmt=yaml';
const MEDIA_YAML_RECORD = 'media:enc=utf8;fmt=yaml;record';
const MEDIA_YAML_LIST = 'media:enc=utf8;fmt=yaml;list';
const MEDIA_YAML_LIST_RECORD = 'media:enc=utf8;fmt=yaml;list;record';
const MEDIA_CSV = 'media:enc=utf8;fmt=csv;list;record';
const MEDIA_CSV_LIST = 'media:enc=utf8;fmt=csv;list;record';

// File path type — for arguments that represent filesystem paths.
// There is a single media URN; cardinality (single file vs many files)
// is carried on the wire via is_sequence, not via URN tags.
const MEDIA_FILE_PATH = 'media:enc=utf8;file-path';

// Semantic text input types - distinguished by their purpose/context
// Media URN for model spec (provider:model format, HuggingFace name, etc.) - scalar by default
const MEDIA_MODEL_SPEC = 'media:enc=utf8;model-spec';
// Media URN for MLX model path - scalar by default
const MEDIA_MLX_MODEL_PATH = 'media:enc=utf8;mlx-model-path';
// Media URN for model repository (input for list-models) - has record marker
const MEDIA_MODEL_REPO = 'media:enc=utf8;fmt=json;model-repo;record';

// CAPDAG output types - record marker for structured JSON objects, list marker for arrays
// Media URN for model dimension output - scalar by default (no list marker)
const MEDIA_MODEL_DIM = 'media:integer;model-dim;numeric';
// Media URN for model download output - has record marker
const MEDIA_DOWNLOAD_OUTPUT = 'media:download-result;enc=utf8;fmt=json;record';
// Media URN for model list output - has record marker
const MEDIA_LIST_OUTPUT = 'media:enc=utf8;fmt=json;model-list;record';
// Media URN for model status output - has record marker
const MEDIA_STATUS_OUTPUT = 'media:enc=utf8;fmt=json;model-status;record';
// Media URN for model contents output - has record marker
const MEDIA_CONTENTS_OUTPUT = 'media:enc=utf8;fmt=json;model-contents;record';
// Media URN for model availability output - has record marker
const MEDIA_AVAILABILITY_OUTPUT = 'media:enc=utf8;fmt=json;model-availability;record';
// Media URN for model path output - has record marker
const MEDIA_PATH_OUTPUT = 'media:enc=utf8;fmt=json;model-path;record';
// Media URN for embedding vector output - has record marker
const MEDIA_EMBEDDING_VECTOR = 'media:embedding-vector;enc=utf8;fmt=json;record';
// Media URN for a vision model's description of an image, as content: prose
// (`text=prose`, so every cap that reads text as language accepts it) whose
// kind is `text-kind=image-description`. No file type carries a text kind.
const MEDIA_IMAGE_DESCRIPTION = 'media:enc=utf8;text=prose;text-kind=image-description';
// Media URN for transcription output - has record marker
const MEDIA_TRANSCRIPT_OUTPUT = 'media:enc=utf8;fmt=json;record;transcript';
// Media URN for decision output - JSON record
const MEDIA_DECISION = 'media:decision;enc=utf8;fmt=json;record';
// Media URN for a single page of prose extracted from a document, as content
const MEDIA_TEXTABLE_PAGE = 'media:enc=utf8;page;text=prose';
// Media URN for Hugging Face API token (secret)
const MEDIA_HF_TOKEN = 'media:enc=utf8;hf-token;secret';
// Media URN for a list of model architectures — JSON record
const MEDIA_MODEL_ARCH_LIST = 'media:enc=utf8;fmt=json;model-arch-list;record';
// Media URN for a model search request — JSON record
const MEDIA_MODEL_SEARCH_REQUEST = 'media:enc=utf8;fmt=json;model-search-request;record';
// Media URN for a model search response — JSON record
const MEDIA_MODEL_SEARCH_RESPONSE = 'media:enc=utf8;fmt=json;model-search-response;record';
// Media URN for model filter resolution — JSON record
const MEDIA_MODEL_FILTER_RESOLUTION = 'media:enc=utf8;fmt=json;model-filter-resolution;record';
// Collection types
const MEDIA_COLLECTION = 'media:collection;record';
const MEDIA_COLLECTION_LIST = 'media:collection;list;record';
// Media URN for adapter selection output - JSON record
const MEDIA_ADAPTER_SELECTION = 'media:adapter-selection;enc=utf8;fmt=json;record';
// Fabric registry lookup wire types (consumed/produced by cap:lookup-cap;fabric
// and cap:lookup-media-def;fabric, both implemented by fetchcartridge).
const MEDIA_CAP_URN = 'media:cap-urn;enc=utf8';
const MEDIA_MEDIA_URN = 'media:enc=utf8;media-urn';
const MEDIA_FABRIC_DEFVER = 'media:defver;enc=utf8';
const MEDIA_CAP_DEFINITION = 'media:cap-definition;enc=utf8;fmt=json;record';
const MEDIA_MEDIA_DEFINITION = 'media:enc=utf8;fmt=json;media-definition;record';

// =============================================================================
// STANDARD CAP URN CONSTANTS
// =============================================================================

// Standard identity capability URN.
// Accepts any media type as input and preserves the runtime media identity.
const CAP_IDENTITY = 'cap:effect=none';

// Adapter-selection capability. Its output is optional: a cartridge with nothing to claim gives
// no answer, and the default implementation ends with an empty END (no claim). Cartridges that
// inspect file content override it with a handler that answers {"media_urns": [...]}, naming at
// least one claim, when it has one.
const CAP_ADAPTER_SELECTION = 'cap:in="media:";out="media:adapter-selection;enc=utf8;fmt=json;record"';

// Fabric registry lookup caps. Implemented by fetchcartridge.
// CAP_LOOKUP_CAP_FABRIC resolves a canonical cap URN to its full flattened
// cap definition; CAP_LOOKUP_MEDIA_DEF_FABRIC does the same for media defs.
const CAP_LOOKUP_CAP_FABRIC = 'cap:in="media:cap-urn;enc=utf8";fabric;lookup-cap;out="media:cap-definition;enc=utf8;fmt=json;record"';
const CAP_LOOKUP_MEDIA_DEF_FABRIC = 'cap:in="media:enc=utf8;media-urn";fabric;lookup-media-def;out="media:enc=utf8;fmt=json;media-definition;record"';

// =============================================================================
// MEDIA URN CLASS
// =============================================================================

/**
 * Error types for MediaUrn operations
 */
class MediaUrnError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'MediaUrnError';
    this.code = code;
  }
}

const MediaUrnErrorCodes = {
  INVALID_PREFIX: 'INVALID_PREFIX',
  /** `media:void` was combined with one or more other tags. The unit
   * type is atomic — there is no lattice underneath it. Reasons for
   * "why void was used" belong on cap-tags or args, not on the
   * media URN. */
  VOID_NOT_ATOMIC: 'VOID_NOT_ATOMIC',
};

/**
 * MediaUrn wraps a TaggedUrn with prefix validation and media-specific convenience methods.
 * Mirrors the Rust MediaUrn type.
 */
class MediaUrn {
  /**
   * @param {TaggedUrn} taggedUrn - A parsed TaggedUrn with prefix 'media'
   */
  constructor(taggedUrn) {
    if (taggedUrn.getPrefix() !== 'media') {
      throw new MediaUrnError(
        MediaUrnErrorCodes.INVALID_PREFIX,
        `Expected prefix 'media', got '${taggedUrn.getPrefix()}'`
      );
    }
    // Enforce media:void atomicity. The unit type has no lattice
    // underneath it; refinements are conceptually wrong. Only the void
    // marker is atomic: media:!void;… and media:?void;… do not say void.
    const tagKeys = Object.keys(taggedUrn.tags);
    if (taggedUrn.hasMarkerTag('void') && tagKeys.length > 1) {
      const extras = tagKeys.filter((k) => k !== 'void').sort();
      throw new MediaUrnError(
        MediaUrnErrorCodes.VOID_NOT_ATOMIC,
        `media:void is atomic and cannot be refined; got extra tag(s): ${extras.join(', ')}. ` +
          'Move why/how this void is used into cap-tags or args, not the media URN.'
      );
    }
    this._urn = taggedUrn;
  }

  /**
   * Parse a media URN string. Validates the prefix is 'media'.
   * @param {string} str - The media URN string (e.g., "media:document;ext=pdf")
   * @returns {MediaUrn}
   * @throws {MediaUrnError} If prefix is not 'media'
   */
  static fromString(str) {
    const urn = TaggedUrn.fromString(str);
    return new MediaUrn(urn);
  }

  // =========================================================================
  // CARDINALITY (list marker)
  // =========================================================================

  /**
   * Returns true if this media URN describes list-type data (has `list` marker tag).
   * This is a semantic type check — it means "the data format IS a list/array".
   * This does NOT indicate input cardinality (single vs multiple items).
   * Cardinality is tracked by is_sequence on the wire protocol, not by URN tags.
   * @returns {boolean}
   */
  isList() { return this._hasMarkerTag('list'); }

  /**
   * Returns true if this media is a scalar (no `list` marker).
   * Scalar is the default cardinality.
   * @returns {boolean}
   */
  isScalar() { return !this._hasMarkerTag('list'); }

  // =========================================================================
  // STRUCTURE (record marker)
  // =========================================================================

  /**
   * Returns true if this media is a record (has `record` marker tag).
   * A record has internal key-value structure (e.g., JSON object).
   * @returns {boolean}
   */
  isRecord() { return this._hasMarkerTag('record'); }

  /**
   * Returns true if this media is opaque (no `record` marker).
   * Opaque is the default structure - no internal fields recognized.
   * @returns {boolean}
   */
  isOpaque() { return !this._hasMarkerTag('record'); }

  // =========================================================================
  // HELPER: Check for marker tag presence
  // =========================================================================

  /**
   * Check if a marker tag (present, written as just the key) is present.
   * @param {string} tagName
   * @returns {boolean}
   * @private
   */
  _hasMarkerTag(tagName) {
    return this._urn.hasMarkerTag(tagName);
  }

  /** @returns {boolean} True if the content format is JSON (`fmt=json`) */
  isJson() { return this.exactValue('fmt') === 'json'; }

  /** @returns {boolean} True if the "void" marker tag is present —
   *  the **unit type** in the type-theoretic reading. media:void is
   *  the nullary value; NOT "invalid" or "absent". */
  isVoid() { return this._hasMarkerTag('void'); }

  /** @returns {boolean} True if this is the **top** media URN — the
   *  universal wildcard `media:` with no tags. Order-theoretically,
   *  every other media URN conformsTo this one. Distinct from
   *  isVoid(): top means "any data type accepted here," void means
   *  "no data flows here." */
  isTop() { return Object.keys(this._urn.tags).length === 0; }

  /** @returns {boolean} True if the "image" marker tag is present */
  isImage() { return this._hasMarkerTag('image'); }

  /** @returns {boolean} True if the "audio" marker tag is present */
  isAudio() { return this._hasMarkerTag('audio'); }

  /** @returns {boolean} True if the "video" marker tag is present */
  isVideo() { return this._hasMarkerTag('video'); }

  /** @returns {boolean} True if the "numeric" marker tag is present */
  isNumeric() { return this._hasMarkerTag('numeric'); }

  /** @returns {boolean} True if the "bool" marker tag is present */
  isBool() { return this._hasMarkerTag('bool'); }

  /**
   * Returns true if this value's content format is YAML (`fmt=yaml`).
   * @returns {boolean}
   */
  isYaml() {
    return this.exactValue('fmt') === 'yaml';
  }

  /**
   * Returns true if this value's content format is CSV (`fmt=csv`).
   * @returns {boolean}
   */
  isCsv() {
    return this.exactValue('fmt') === 'csv';
  }

  /**
   * True if this URN specializes `media:file-path`. There is a single
   * file-path media URN; cardinality (single file vs many) is carried on
   * the wire via `is_sequence`, not via URN tags.
   * @returns {boolean}
   */
  isFilePath() { return this._hasMarkerTag('file-path'); }

  /**
   * True if this URN carries the `live` marker tag — a live-feed
   * REFERENCE (13.2 §Reference Media): the arg value is a selector record
   * the runtime resolves into an unbounded content stream via a registered
   * provider, the same transport-resolution family as `media:file-path`.
   * This is the canonical membership predicate for that family; callers
   * must not test the `live` tag themselves.
   * @returns {boolean}
   */
  isLiveFeed() { return this._hasMarkerTag('live'); }

  /**
   * Check if this represents a collection type.
   * Returns true if the "collection" marker tag is present.
   * @returns {boolean}
   */
  isCollection() { return this._hasMarkerTag('collection'); }

  /**
   * Check if this media URN conforms to another (pattern).
   * @param {MediaUrn} pattern
   * @returns {boolean}
   */
  conformsTo(pattern) { return this._urn.conformsTo(pattern._urn); }

  /**
   * Check if this media URN (as pattern) accepts an instance.
   * @param {MediaUrn} instance
   * @returns {boolean}
   */
  accepts(instance) { return this._urn.accepts(instance._urn); }

  /**
   * Whether this media type and `other` COULD describe the same value: not a
   * guarantee (conformsTo), and not excluded. `media:ext` meets
   * `media:document;ext=pdf`; `media:document;ext=pdf` does not meet `media:ext=png`.
   * @param {MediaUrn} other
   * @returns {boolean}
   */
  meets(other) { return this._urn.meets(other._urn); }

  /**
   * Whether a VALUE whose media this is satisfies the type `pattern`.
   *
   * conformsTo compares two types, and a type that does not mention a key
   * says nothing about it. A value that exists is complete: the tags it does
   * not have, it does not have. Use this where the receiver is the media of
   * actual data — a stream that arrived, an output that was produced.
   * @param {MediaUrn} pattern
   * @returns {boolean}
   */
  satisfies(pattern) { return this._urn.satisfies(pattern._urn); }

  /**
   * Whether a value whose media this is COULD satisfy `pattern`.
   * @param {MediaUrn} pattern
   * @returns {boolean}
   */
  maySatisfy(pattern) { return this._urn.maySatisfy(pattern._urn); }

  /** @returns {number} Specificity score (tag count based) */
  specificity() { return this._urn.specificity(); }

  /**
   * The file extension: the exact value of the ext tag, if it has one.
   * @returns {string|null}
   */
  extension() {
    const ext = this.exactValue('ext');
    return ext !== undefined ? ext : null;
  }

  /**
   * Whether this media URN writes the exact value `value` for `key`
   * (`key=value`).
   * @param {string} key
   * @param {string} value
   * @returns {boolean}
   */
  hasTag(key, value) {
    return this._urn.hasTag(key, value);
  }

  /**
   * Whether the tag `tagName` is present as a marker (written as just the key).
   * @param {string} tagName
   * @returns {boolean}
   */
  hasMarkerTag(tagName) {
    return this._urn.hasMarkerTag(tagName);
  }

  /**
   * The constraint this media URN writes for `key` (tagged-urn's
   * Constraint), or undefined when it does not mention it.
   * @param {string} key
   * @returns {Object|undefined}
   */
  getTag(key) { return this._urn.getTag(key); }

  /**
   * The exact value this media URN writes for `key` (`key=value`); undefined
   * when it does not mention the key or constrains it in another form.
   * @param {string} key
   * @returns {string|undefined}
   */
  exactValue(key) {
    const constraint = this._urn.getTag(key);
    const exact = constraint === undefined ? null : Constraint.exactValue(constraint);
    return exact === null ? undefined : exact;
  }

  /**
   * The same media URN with `key` set to `constraint` (tagged-urn's
   * Constraint). The key must be an identifier.
   * @param {string} key
   * @param {Object} constraint
   * @returns {MediaUrn}
   */
  withTag(key, constraint) {
    return new MediaUrn(this._urn.withTag(key, constraint));
  }

  /** @returns {string} Canonical string representation */
  toString() { return this._urn.toString(); }

  /**
   * Check if two media URNs are equivalent (each accepts the other).
   * isEquivalent(other) ≡ accepts(other) && other.accepts(this)
   * @param {MediaUrn} other
   * @returns {boolean}
   */
  isEquivalent(other) { return this._urn.isEquivalent(other._urn); }

  /**
   * The structural order of two media URNs, read from what they say and never
   * from their text: the scheme, then the tags in key order, each by its key,
   * then by its constraint's form in the truth table's order (`?k`, `k?=…`,
   * `k=…|!`, `k`, `k!=…`, `k=…`, `!k`), then by its values as a sorted set; a
   * URN whose tags are the beginning of another's stands first. It is -1, 0
   * or 1, decided by the proved model (`Detect.mediaOrder`), whose
   * `mediaOrder_eq` says two URNs it puts in one place are equivalent. Where
   * media types are listed in a fixed order, they are put in this one.
   * @param {MediaUrn} other
   * @returns {number}
   */
  structuralCmp(other) {
    const order = model.mediaOrder(modelUrn(this._urn), modelUrn(other._urn));
    return order.kind === 'lt' ? -1 : order.kind === 'eq' ? 0 : 1;
  }

  /**
   * The base of this URN written as a reference: the URN without every tag
   * that lets its key be absent (`!k`, `?k`, `k?=v`, `k=a|b|!`). Such a tag
   * does not name only values — `!k` says the dim has none, `?k` leaves it
   * open — so it refines a published type rather than naming another:
   * `media:enc=utf8;fmt=json;!ext` and `media:enc=utf8;fmt=json;?list;?record`
   * both have the base `media:enc=utf8;fmt=json`. Which tags go is decided
   * from the parsed constraint by tagged-urn's model (`TaggedUrn.admitsAbsence`).
   *
   * The base is what the reference's shapes are cut from, not a definition:
   * the reference resolves to the published definition of each of the base's
   * `splits`, so a base naming a set of values
   * (`media:enc=utf8;text=prose|pip-requirements`) resolves to one definition
   * for each value.
   * @returns {MediaUrn}
   */
  referenceBase() {
    let base = this._urn;
    for (const key of Object.keys(this._urn.tags)) {
      if (this._urn.admitsAbsence(key)) base = base.withoutTag(key);
    }
    return new MediaUrn(base);
  }

  /**
   * The most specific media type every one of `urns` conforms to: their common
   * denominator, as a gather's element type or the meeting point where branches
   * of different media converge.
   *
   * Made by tagged-urn's proved model (`TaggedUrn.leastUpperBound`): key by key,
   * the bound allows exactly the states some input allows, and a key some input
   * allows every state of is left out.
   * `[media:document;ext=pdf, media:ext=png;image]` gives `media:ext=pdf|png`; no
   * inputs give `media:`.
   * @param {MediaUrn[]} urns
   * @returns {MediaUrn}
   */
  static leastUpperBound(urns) {
    return new MediaUrn(TaggedUrn.leastUpperBound('media', urns.map((u) => u._urn)));
  }

  /**
   * The shapes this media type may have: at every key it writes, absence apart
   * from presence, and each value of a finite set apart from the others; a key
   * allowing every value but some stays whole. Read complete, the parts hold
   * exactly what this type holds. Made by the proved model (CapDAG.Exec.splits).
   *
   * - `media:enc=utf8;fmt=json;?list` gives `media:enc=utf8;fmt=json;!list` and
   *   `media:enc=utf8;fmt=json;list`
   * - `media:ext=jpeg|png;image` gives `media:ext=jpeg;image` and `media:ext=png;image`
   * @returns {MediaUrn[]}
   */
  splits() {
    return model.splits(modelUrn(this._urn)).map(mediaOfModel);
  }

  /**
   * The bookends a node of this type ends on: for each of its parts (splits),
   * the first of `bookends` that is the same as the part read complete; null
   * when some part is none of them. A route reaching a node that ends on
   * bookends may give a file of any of them. Decided by the proved model
   * (CapDAG.Exec.endsOn).
   * @param {MediaUrn[]} bookends
   * @returns {MediaUrn[]|null}
   */
  endsOn(bookends) {
    const ends = model.endsOn(bookends.map((b) => modelUrn(b._urn)), modelUrn(this._urn));
    return ends === null ? null : ends.map(mediaOfModel);
  }

  /**
   * Check if two media URNs are comparable (on the same specialization chain).
   * isComparable(other) ≡ accepts(other) || other.accepts(this)
   * @param {MediaUrn} other
   * @returns {boolean}
   */
  isComparable(other) { return this._urn.isComparable(other._urn); }

  /**
   * @param {MediaUrn} other
   * @returns {boolean}
   */
  equals(other) { return this._urn.equals(other._urn); }
}

/** Any medium with a text encoding, whichever it is. */
const ANY_ENCODING = MediaUrn.fromString('media:enc');

// =============================================================================
// STANDARD CAP URN BUILDERS
// =============================================================================

/**
 * Build URN for LLM generate-text capability
 * @returns {CapUrn}
 */
function llmGenerateTextUrn() {
  return new CapUrnBuilder()
    .marker('generate-text')
    .marker('llm')
    .marker('ml-model')
    .inSpec(MEDIA_PLAIN_TEXT)
    .outSpec(MEDIA_TXT)
    .build();
}

/**
 * Build URN for render-page-image capability
 * @param {string} inputMedia - The input media URN string
 * @returns {CapUrn}
 */
function renderPageImageUrn(inputMedia) {
  return new CapUrnBuilder()
    .marker('render-page-image')
    .inSpec(inputMedia)
    .outSpec(MEDIA_PNG)
    .build();
}

/** What converting to YAML gives: YAML content, not a file. */
const MEDIA_YAML_CONTENT = 'media:enc=utf8;fmt=yaml;!ext';
/** What converting to JSON gives: JSON content, not a file. */
const MEDIA_JSON_CONTENT = 'media:enc=utf8;fmt=json;!ext';

/**
 * All format conversion paths between JSON, YAML, CSV and text lists. `effect`
 * is CapEffect.PATCH for a conversion that keeps the shape it is given (JSON <->
 * YAML: a list stays a list, a record a record), and CapEffect.DECLARED for one
 * whose output names what it gives. `marker` is the marker its published cap
 * carries beside `convert-format`, naming the conversion (`json-to-yaml`,
 * `yaml-to-json`), or null when the cap has only `convert-format`.
 * @returns {Array<{inMedia: string, outMedia: string, effect: string, marker: (string|null), title: string, description: string}>}
 */
function allFormatConversionPaths() {
  const path = (inMedia, outMedia, effect, marker, title, description) =>
    ({ inMedia, outMedia, effect, marker, title, description });
  return [
    // JSON <-> YAML: one patch each way, keeping whatever shape it is given
    path(MEDIA_JSON_VALUE, MEDIA_YAML_CONTENT, CapEffect.PATCH, 'json-to-yaml',
      'Convert JSON to YAML', 'Re-serialize any JSON value as YAML, keeping its shape'),
    path(MEDIA_YAML_VALUE, MEDIA_JSON_CONTENT, CapEffect.PATCH, 'yaml-to-json',
      'Convert YAML to JSON', 'Re-serialize any YAML value as JSON, keeping its shape'),
    // JSON list of records <-> CSV
    path(MEDIA_JSON_LIST_RECORD, MEDIA_CSV, CapEffect.DECLARED, null,
      'Convert JSON Array of Objects to CSV', 'Convert a JSON array of objects to CSV format'),
    path(MEDIA_CSV, MEDIA_JSON_LIST_RECORD, CapEffect.DECLARED, null,
      'Convert CSV to JSON Array of Objects', 'Convert CSV data to a JSON array of objects'),
    // YAML list of records <-> CSV
    path(MEDIA_YAML_LIST_RECORD, MEDIA_CSV, CapEffect.DECLARED, null,
      'Convert YAML List of Mappings to CSV', 'Convert a YAML list of mappings to CSV format'),
    path(MEDIA_CSV, MEDIA_YAML_LIST_RECORD, CapEffect.DECLARED, null,
      'Convert CSV to YAML List of Mappings', 'Convert CSV data to a YAML list of mappings'),
    // Text list <-> JSON list
    path(MEDIA_STRING_LIST, MEDIA_JSON_LIST, CapEffect.DECLARED, null,
      'Convert Text List to JSON Array', 'Convert a list of text values to a JSON array'),
    path(MEDIA_JSON_LIST, MEDIA_STRING_LIST, CapEffect.DECLARED, null,
      'Convert JSON Array to Text List', 'Convert a JSON array to a list of text values'),
    // Text list <-> YAML list
    path(MEDIA_STRING_LIST, MEDIA_YAML_LIST, CapEffect.DECLARED, null,
      'Convert Text List to YAML Sequence', 'Convert a list of text values to a YAML sequence'),
    path(MEDIA_YAML_LIST, MEDIA_STRING_LIST, CapEffect.DECLARED, null,
      'Convert YAML Sequence to Text List', 'Convert a YAML sequence to a list of text values'),
    // Text list <-> CSV
    path(MEDIA_STRING_LIST, MEDIA_CSV, CapEffect.DECLARED, null,
      'Convert Text List to CSV', 'Convert a list of text values to CSV format'),
    path(MEDIA_CSV, MEDIA_STRING_LIST, CapEffect.DECLARED, null,
      'Convert CSV to Text List', 'Convert CSV data to a list of text values'),
  ];
}

/**
 * Build the URN of a format conversion: its published cap's URN. Every format
 * conversion carries the `convert-format` marker, and the one its path names.
 * @param {{inMedia: string, outMedia: string, effect: string, marker: (string|null)}} path - A path of allFormatConversionPaths()
 * @returns {CapUrn}
 */
function formatConversionUrn(path) {
  const builder = new CapUrnBuilder().marker('convert-format');
  if (path.marker !== null) {
    builder.marker(path.marker);
  }
  return builder
    .inSpec(path.inMedia)
    .outSpec(path.outMedia)
    .effect(path.effect)
    .build();
}

/**
 * Map a primitive type name to the corresponding media URN string.
 * @param {string} typeName - The type name (e.g., 'string', 'integer', 'string-list')
 * @returns {string|null} The media URN string, or null if not recognized
 */
function mediaUrnForType(typeName) {
  switch (typeName) {
    case 'string': return MEDIA_STRING;
    case 'integer': return MEDIA_INTEGER;
    case 'number': return MEDIA_NUMBER;
    case 'boolean': return MEDIA_BOOLEAN;
    case 'object': return MEDIA_OBJECT;
    case 'string-list': return MEDIA_STRING_LIST;
    case 'integer-list': return MEDIA_INTEGER_LIST;
    case 'number-list': return MEDIA_NUMBER_LIST;
    case 'boolean-list': return MEDIA_BOOLEAN_LIST;
    case 'object-list': return MEDIA_OBJECT_LIST;
    default: return null;
  }
}

/**
 * Build URN for model-availability capability
 * @returns {CapUrn}
 */
function modelAvailabilityUrn() {
  return new CapUrnBuilder()
    .marker('model-availability')
    .inSpec(MEDIA_MODEL_SPEC)
    .outSpec(MEDIA_AVAILABILITY_OUTPUT)
    .build();
}

/**
 * Build URN for model-path capability
 * @returns {CapUrn}
 */
function modelPathUrn() {
  return new CapUrnBuilder()
    .marker('model-path')
    .inSpec(MEDIA_MODEL_SPEC)
    .outSpec(MEDIA_PATH_OUTPUT)
    .build();
}

// =============================================================================
// SCHEMA URL CONFIGURATION
// =============================================================================

/** Base URL for capdag schemas. */
const DEFAULT_SCHEMA_BASE = 'https://capdag.com/schema';

/**
 * Get a profile URL for the given profile name
 *
 * @param {string} profileName - The profile name (e.g., 'str', 'int')
 * @returns {string} The full profile URL
 */
function getProfileURL(profileName) {
  return `${DEFAULT_SCHEMA_BASE}/${profileName}`;
}

/**
 * Validate a build-time `MFR_CARTRIDGE_REGISTRY_URL` value and reduce it to
 * the registry identity the build is published against.
 *
 * Mirrors capdag::bifaci::manifest::registry_url_from_build_env. The Rust
 * version is a compile-time `const fn` fed `option_env!(...)`; in JS the
 * equivalent input is the raw env value at process start
 * (`process.env.MFR_CARTRIDGE_REGISTRY_URL`), where an absent variable is
 * `undefined`.
 *
 * Valid states:
 * - `null`/`undefined` => dev build; registry identity is absent and the
 *   build must use the on-disk `dev/` slot. Returns `null`.
 * - a non-empty string => published-registry build. Returned verbatim.
 *
 * Invalid state:
 * - the empty string => the caller exported the variable with an empty value.
 *   This is neither a dev build nor a valid registry identity, and it MUST
 *   fail hard (throw) so the build can never silently hash the empty string
 *   into a fake registry slug. The Rust port panics here; the JS port throws
 *   with the same message — no fallback.
 *
 * @param {string|null|undefined} raw - The raw build-env value.
 * @returns {string|null} `null` for a dev build, or the verbatim non-empty URL.
 * @throws {Error} when `raw` is the empty string.
 */
function registryUrlFromBuildEnv(raw) {
  if (raw === null || raw === undefined) {
    return null;
  }
  if (raw === '') {
    throw new Error(
      'MFR_CARTRIDGE_REGISTRY_URL must be unset for dev builds or set to a non-empty registry URL for published builds; empty string is invalid'
    );
  }
  return raw;
}

// =============================================================================
// MEDIA URN TAG UTILITIES
// =============================================================================
// NOTE: The MEDIA_X constants above are convenience values for referencing
// common media URNs in code. Resolution must go through mediaDefs tables -
// there is NO built-in resolution.

/**
 * Resolved MediaDef structure
 *
 * A MediaDef is a resolved media definition containing information about
 * a value type in the CAPDAG system. MediaDefs are identified by unique media URNs
 * and contain fields like media_type, profile_uri, schema, etc.
 *
 * MediaDefs are defined in JSON files in the registry or inline in cap definitions.
 */
class MediaDef {
  /**
   * Create a new MediaDef
   * @param {string} contentType - The MIME content type
   * @param {string|null} profile - Optional profile URL
   * @param {Object|null} schema - Optional JSON Schema for local validation
   * @param {string|null} title - Optional display-friendly title
   * @param {string|null} description - Optional short plain-text description
   * @param {string|null} mediaUrn - Source media URN for tag-based checks
   * @param {Object|null} validation - Optional validation rules (min, max, min_length, max_length, pattern, allowed_values)
   * @param {Object|null} metadata - Optional metadata (arbitrary key-value pairs for display/categorization)
   * @param {string[]} extensions - File extensions for storing this media type (e.g., ['pdf'], ['jpg', 'jpeg'])
   * @param {string|null} documentation - Optional long-form markdown documentation. Rendered in media info panels, the cap navigator, capdag-dot-com, and anywhere else a rich-text explanation of the media def is useful. Only what is specific to this media def: what the dims it was built from mean is documented with each dim.
   * @param {DimRef[]} dims - The dims this media def was built from, and the value chosen from each, in the order its source references them. Each dim is published on its own (`FabricRegistryClient.getDim`); a reader shows its documentation beside `documentation`. Empty when built from no dim.
   */
  constructor(contentType, profile = null, schema = null, title = null, description = null, mediaUrn = null, validation = null, metadata = null, extensions = [], documentation = null, dims = []) {
    this.contentType = contentType;
    this.profile = profile;
    this.schema = schema;
    this.title = title;
    this.description = description;
    this.mediaUrn = mediaUrn;
    this.validation = validation;
    this.metadata = metadata;
    this.extensions = extensions;
    this.documentation = documentation;
    this.dims = dims;
  }

  /**
   * Get the parsed MediaUrn object for this spec. Lazily created and cached.
   * @returns {MediaUrn|null} The parsed MediaUrn, or null if no mediaUrn string
   */
  parsedMediaUrn() {
    if (!this.mediaUrn) return null;
    if (!this._parsedMediaUrn) {
      this._parsedMediaUrn = MediaUrn.fromString(this.mediaUrn);
    }
    return this._parsedMediaUrn;
  }

  /** @returns {boolean} True if binary (no guaranteed `enc` encoding tag — not text-representable) */
  isBinary() {
    const mu = this.parsedMediaUrn();
    return mu ? !mu.conformsTo(ANY_ENCODING) : false;
  }

  /** @returns {boolean} True if record structure (has record marker) */
  isRecord() {
    const mu = this.parsedMediaUrn();
    return mu ? mu.isRecord() : false;
  }

  /** @returns {boolean} True if opaque structure (no record marker) */
  isOpaque() {
    const mu = this.parsedMediaUrn();
    return mu ? mu.isOpaque() : false;
  }

  /** @returns {boolean} True if scalar value (no list marker) */
  isScalar() {
    const mu = this.parsedMediaUrn();
    return mu ? mu.isScalar() : false;
  }

  /** @returns {boolean} True if list/array (has list marker) */
  isList() {
    const mu = this.parsedMediaUrn();
    return mu ? mu.isList() : false;
  }

  /** @returns {boolean} True if JSON representation (json tag present) */
  isJSON() {
    const mu = this.parsedMediaUrn();
    return mu ? mu.isJson() : false;
  }

  /** @returns {boolean} True if text-representable: it guarantees an `enc` encoding tag (conforms to `media:enc`) */
  isText() {
    const mu = this.parsedMediaUrn();
    return mu ? mu.conformsTo(ANY_ENCODING) : false;
  }

  /** @returns {boolean} True if image (image tag present) */
  isImage() {
    const mu = this.parsedMediaUrn();
    return mu ? mu.isImage() : false;
  }

  /** @returns {boolean} True if audio (audio tag present) */
  isAudio() {
    const mu = this.parsedMediaUrn();
    return mu ? mu.isAudio() : false;
  }

  /** @returns {boolean} True if video (video tag present) */
  isVideo() {
    const mu = this.parsedMediaUrn();
    return mu ? mu.isVideo() : false;
  }

  /** @returns {boolean} True if numeric (numeric tag present) */
  isNumeric() {
    const mu = this.parsedMediaUrn();
    return mu ? mu.isNumeric() : false;
  }

  /** @returns {boolean} True if boolean (bool tag present) */
  isBool() {
    const mu = this.parsedMediaUrn();
    return mu ? mu.isBool() : false;
  }

  /**
   * Get the primary type (e.g., "image" from "image/png")
   * @returns {string} The primary type
   */
  primaryType() {
    return this.contentType.split('/')[0];
  }

  /**
   * Get the subtype (e.g., "png" from "image/png")
   * @returns {string|undefined} The subtype
   */
  subtype() {
    const parts = this.contentType.split('/');
    return parts.length > 1 ? parts[1] : undefined;
  }

  /**
   * Get the canonical string representation
   * Format: <media-type>; profile="<url>" (no content-type: prefix)
   * @returns {string} The media_def as a string
   */
  toString() {
    if (this.profile) {
      return `${this.contentType}; profile="${this.profile}"`;
    }
    return this.contentType;
  }
}

/**
 * Resolve a media URN a cap names to the definitions it is held with: the
 * definition of each shape of its base, in the shapes' order.
 *
 * This is the single resolution path for every lookup of a cap's media URN in
 * a list of definitions. The base sets aside every tag that lets its key be
 * absent (`!k`, `?k`, `k=a|b|!`), and a base naming a set of values at a key
 * names one kind for each value, so
 * `media:enc=utf8;text=prose|pip-requirements;!ext` resolves to the prose
 * definition and the pip requirements definition, and a URN naming one kind
 * to its one definition. Each MediaDef carries its definition's URN. A value
 * of the URN is a value of some one of them.
 *
 * @param {string} mediaUrn - The media URN (e.g., "media:enc=utf8")
 * @param {Array} mediaDefs - The definitions (each item has urn, media_type, title, etc.)
 * @returns {MediaDef[]} The definition of each shape
 * @throws {MediaDefError} MALFORMED_MEDIA_URN when the URN does not parse;
 *   UNRESOLVABLE_MEDIA_URN naming the shape `mediaDefs` holds no definition
 *   of, or the definition that is not one
 */
function resolveMediaUrn(mediaUrn, mediaDefs) {
  if (!Array.isArray(mediaDefs)) {
    throw new TypeError(`the media definitions '${mediaUrn}' is resolved in are an array, not ${JSON.stringify(mediaDefs)}`);
  }
  let parsed;
  try {
    parsed = MediaUrn.fromString(mediaUrn);
  } catch (error) {
    throw new MediaDefError(MediaDefErrorCodes.MALFORMED_MEDIA_URN,
      `media URN '${mediaUrn}' does not parse: ${error.message}`, { mediaUrn });
  }
  return parsed.referenceBase().splits().map(part => {
    const shape = part.toString();
    const def = mediaDefs.find(each => MediaUrn.fromString(each.urn).toString() === shape);
    if (def === undefined) {
      throw new MediaDefError(MediaDefErrorCodes.UNRESOLVABLE_MEDIA_URN,
        `media URN '${mediaUrn}' has no definition of its shape '${shape}': it is not among the media definitions`,
        { mediaUrn, shape });
    }
    return mediaDefOfObject(def);
  });
}

/**
 * A media definition in its object form, as a MediaDef carrying its URN:
 * { urn, media_type, title, profile_uri?, schema?, description?,
 * documentation?, dims?, validation?, metadata?, extensions? }.
 * @param {Object} def
 * @returns {MediaDef}
 * @throws {MediaDefError} When it names no media type
 */
function mediaDefOfObject(def) {
  const mediaUrn = def.urn;
  const mediaType = def.media_type || def.mediaType;
  const profileUri = def.profile_uri || def.profileUri || null;
  const schema = def.schema === undefined ? null : def.schema;
  const title = def.title || null;
  const description = def.description || null;
  // Long-form markdown body for rich info panels. Strict snake_case
  // (`documentation`) to match the JSON schema; no camelCase fallback because
  // all generator pipelines write the canonical form.
  const documentation = typeof def.documentation === 'string' && def.documentation.length > 0
    ? def.documentation
    : null;
  const validation = def.validation || null;
  const metadata = def.metadata || null;
  const extensions = Array.isArray(def.extensions) ? def.extensions : [];
  // The dims it was built from, each entry held to the dim reference keys and
  // each dim named once.
  const dims = dimRefsFromJSON(def.dims, `media def '${mediaUrn}'`);
  if (!mediaType) {
    throw new MediaDefError(
      MediaDefErrorCodes.UNRESOLVABLE_MEDIA_URN,
      `Media URN '${mediaUrn}' has invalid definition: missing media_type`,
      { mediaUrn }
    );
  }
  return new MediaDef(mediaType, profileUri, schema, title, description, mediaUrn, validation, metadata, extensions, documentation, dims);
}

/**
 * Registration attribution - who registered a capability and when
 */
class RegisteredBy {
  /**
   * Create a new registration attribution
   * @param {string} username - Username of the user who registered this capability
   * @param {string} registeredAt - ISO 8601 timestamp of when the capability was registered
   */
  constructor(username, registeredAt) {
    if (!username || typeof username !== 'string') {
      throw new Error('Username is required and must be a string');
    }
    if (!registeredAt || typeof registeredAt !== 'string') {
      throw new Error('RegisteredAt is required and must be a string');
    }
    this.username = username;
    this.registered_at = registeredAt;
  }

  /**
   * Create from JSON representation
   * @param {Object} json - The JSON data
   * @returns {RegisteredBy} The registration attribution instance
   */
  static fromJSON(json) {
    return new RegisteredBy(json.username, json.registered_at);
  }

  /**
   * Convert to JSON representation
   * @returns {Object} The JSON representation
   */
  toJSON() {
    return {
      username: this.username,
      registered_at: this.registered_at
    };
  }
}

// ============================================================================
// CAP ARGUMENT SYSTEM
// ============================================================================

/**
 * Known source keys for argument sources
 */
const KNOWN_SOURCE_KEYS = ['stdin', 'position', 'cli_flag'];

/**
 * Reserved CLI flags that cannot be used
 */
const RESERVED_CLI_FLAGS = ['manifest', '--help', '--version', '-v', '-h'];

/**
 * Argument source - specifies how an argument can be provided
 */
class ArgSource {
  constructor(obj = null) {
    this.stdin = null;    // string (media URN) or null
    this.position = null; // number or null
    this.cli_flag = null; // string or null
    if (obj !== null) {
      if (obj.stdin !== undefined) this.stdin = obj.stdin;
      if (obj.position !== undefined) this.position = obj.position;
      if (obj.cli_flag !== undefined) this.cli_flag = obj.cli_flag;
    }
  }

  /**
   * Create an ArgSource from a JSON object
   * @param {Object} obj - The source object with one of: stdin, position, cli_flag
   * @returns {ArgSource} The ArgSource instance
   * @throws {Error} If unknown keys are present (RULE8)
   */
  static fromJSON(obj) {
    // RULE8: Reject unknown keys
    for (const key of Object.keys(obj)) {
      if (!KNOWN_SOURCE_KEYS.includes(key)) {
        throw new ValidationError('InvalidCapSchema', 'unknown',
          { issue: `Unknown source key: ${key}` });
      }
    }
    const source = new ArgSource();
    if (obj.stdin !== undefined) source.stdin = obj.stdin;
    if (obj.position !== undefined) source.position = obj.position;
    if (obj.cli_flag !== undefined) source.cli_flag = obj.cli_flag;
    return source;
  }

  /**
   * Get the type of this source
   * @returns {string|null} The source type: 'stdin', 'position', 'cli_flag', or null
   */
  getType() {
    if (this.stdin !== null) return 'stdin';
    if (this.position !== null) return 'position';
    if (this.cli_flag !== null) return 'cli_flag';
    return null;
  }

  /**
   * Convert to JSON representation
   * @returns {Object} The JSON representation
   */
  toJSON() {
    if (this.stdin !== null) return { stdin: this.stdin };
    if (this.position !== null) return { position: this.position };
    if (this.cli_flag !== null) return { cli_flag: this.cli_flag };
    return {};
  }
}

/** The definition's argument keys — what every capdag mirror's CapArg carries. */
const CAP_ARG_KEYS = Object.freeze(['media_urn', 'name', 'accepts', 'required', 'sources', 'arg_description', 'default_value', 'metadata', 'is_sequence', 'streaming']);
/** The definition's output keys — what every capdag mirror's CapOutput carries. */
const CAP_OUTPUT_KEYS = Object.freeze(['media_urn', 'name', 'output_description', 'optional', 'carries', 'metadata', 'is_sequence', 'streaming']);
/** What an output carries when it carries the main input's type unchanged. */
const OUTPUT_CARRIES_INPUT = 'input';

function refuseUnknownDefinitionKeys(json, known, what) {
  const unknown = Object.keys(json).filter(key => !known.includes(key)).sort();
  if (unknown.length > 0) {
    throw new Error(
      `${what} carries field(s) this capdag does not know: ${unknown.join(', ')} — ` +
      `the definition comes from a fabric newer than this capdag; the contract is ${known.join(', ')}`
    );
  }
}

/**
 * A definition without its name is not a definition this capdag reads: the
 * name is how a machine says which arg or output it means.
 */
function requireDefinitionName(json, what) {
  if (typeof json.name !== 'string') {
    throw new Error(`${what} is missing field \`name\``);
  }
}

/**
 * Whether `name` can name an argument or an output (RULE17, RULE19): the
 * lexical form of a notation alias, and none of the words notation reads as
 * constants.
 * @param {string} name
 * @returns {boolean}
 */
function isValidDefinitionName(name) {
  if (typeof name !== 'string') return false;
  if (name === 'true' || name === 'false' || name === 'null') return false;
  return /^[A-Za-z_][A-Za-z0-9_-]*$/.test(name);
}

/**
 * Cap argument definition - media_urn is the unique identifier
 */
class CapArg {
  /**
   * Create a new CapArg
   * @param {string} mediaUrn - The unique media URN for this argument
   * @param {string} name - The label a machine selects this arg by: unique
   *   among the cap's args (RULE17). A label only — the arg is identified by
   *   its media URN, and nothing of the URN can be read from the name.
   * @param {boolean} required - Whether this argument is required
   * @param {Array<ArgSource>} sources - How this argument can be provided
   * @param {Object} options - Optional fields: arg_description, default_value, metadata, accepts
   */
  constructor(mediaUrn, name, required, sources, options = {}) {
    if (typeof name !== 'string') {
      throw new Error(`a cap argument's name is a string, not ${JSON.stringify(name)}`);
    }
    if (typeof required !== 'boolean') {
      throw new Error(`a cap argument's required flag is a boolean, not ${JSON.stringify(required)}`);
    }
    this.media_urn = mediaUrn;
    this.name = name;
    // The media type a value bound to this arg must conform to, when that is
    // not the arg's own URN: two args may then accept one type and stay two
    // args. An arg with a stdin source says what it accepts there, and
    // declares none (RULE18).
    this.accepts = (options.accepts !== undefined && options.accepts !== null) ? options.accepts : null;
    this.required = required;
    this.is_sequence = options.is_sequence || false;
    // Consumed WITHOUT a length promise (a feed): the cap processes items as
    // they arrive and may be wired live to an unbounded producer. Orthogonal
    // to is_sequence (cardinality), not part of the URN. Only the main input
    // may stream (RULE14).
    this.streaming = options.streaming || false;
    this.sources = sources;  // Array of ArgSource
    this.arg_description = options.arg_description !== undefined ? options.arg_description : null;
    this.default_value = options.default_value !== undefined ? options.default_value : null;
    this.metadata = options.metadata !== undefined ? options.metadata : null;
  }

  /**
   * Create a CapArg from JSON
   * @param {Object} json - The JSON representation
   * @returns {CapArg} The CapArg instance
   */
  static fromJSON(json) {
    // A key this definition does not know is a fabric NEWER than this
    // capdag — a contract this build cannot honour. Dropping it would let a
    // cartridge advertise a contract the fabric never made (this is how a
    // `streaming` argument once went out as bounded); it is refused, named.
    // Mirrors Rust `deny_unknown_fields`.
    refuseUnknownDefinitionKeys(json, CAP_ARG_KEYS, 'cap argument');
    requireDefinitionName(json, 'cap argument');
    const sources = (json.sources || []).map(s => ArgSource.fromJSON(s));
    return new CapArg(
      json.media_urn,
      json.name,
      json.required === true,
      sources,
      {
        is_sequence: json.is_sequence,
        streaming: json.streaming,
        arg_description: json.arg_description,
        default_value: json.default_value,
        metadata: json.metadata,
        accepts: json.accepts
      }
    );
  }

  /**
   * Convert to JSON representation
   * @returns {Object} The JSON representation
   */
  toJSON() {
    const result = {
      media_urn: this.media_urn,
      name: this.name
    };
    if (this.accepts !== null) result.accepts = this.accepts;
    result.required = this.required;
    result.sources = this.sources.map(s => s.toJSON());
    if (this.is_sequence) result.is_sequence = true;
    if (this.streaming) result.streaming = true;
    if (this.arg_description !== null && this.arg_description !== undefined) {
      result.arg_description = this.arg_description;
    }
    if (this.default_value !== null && this.default_value !== undefined) {
      result.default_value = this.default_value;
    }
    if (this.metadata !== null && this.metadata !== undefined) {
      result.metadata = this.metadata;
    }
    return result;
  }

  /**
   * The label a machine selects this arg by.
   * @returns {string}
   */
  getName() {
    return this.name;
  }

  /**
   * This arg, declaring the type it accepts (see `accepts`). The arg it is
   * made from is not changed.
   * @param {string} accepts - The media URN a value bound to it must conform to
   * @returns {CapArg}
   */
  accepting(accepts) {
    return new CapArg(this.media_urn, this.name, this.required, this.sources, {
      is_sequence: this.is_sequence,
      streaming: this.streaming,
      arg_description: this.arg_description,
      default_value: this.default_value,
      metadata: this.metadata,
      accepts
    });
  }

  /**
   * The media URN a value bound to this arg must conform to: its stdin
   * source's URN when it declares one (the main input), else what it says it
   * accepts, else its own media URN. This is what matching reads. It is not
   * what the stream is delivered under — that is `streamUrn()`, which for an
   * arg with `accepts` is its own URN, so two args accepting one type stay
   * distinct on the wire.
   * @returns {string}
   */
  acceptedUrn() {
    const stdinSource = this.sources.find(s => s.stdin !== null);
    if (stdinSource) return stdinSource.stdin;
    if (this.accepts !== null) return this.accepts;
    return this.media_urn;
  }

  /**
   * Check if this argument has a stdin source: it is then the cap's main
   * input (RULE3, RULE15).
   * @returns {boolean} True if has stdin source
   */
  hasStdinSource() {
    return this.sources.some(s => s.stdin !== null);
  }

  /**
   * Get the stdin media URN if present
   * @returns {string|null} The stdin media URN or null
   */
  getStdinMediaUrn() {
    const stdinSource = this.sources.find(s => s.stdin !== null);
    return stdinSource ? stdinSource.stdin : null;
  }

  /**
   * The media URN the runtime demuxes this arg's input stream by: its
   * stdin source URN if it declares one, otherwise its declared slot
   * media URN. A cap need not declare any stdin source at all — a
   * producer-fed arg may be delivered by its declared URN — so this
   * never assumes a stdin source exists.
   * Mirrors Rust: CapArg::stream_urn()
   * @returns {string} The stream media URN
   */
  streamUrn() {
    const stdinSource = this.sources.find(s => s.stdin !== null);
    return stdinSource ? stdinSource.stdin : this.media_urn;
  }

  /**
   * Whether this arg is the cap's MAIN input relative to `inSpec` (the cap
   * URN's `in=` value): it declares a stdin source whose URN is `in=`. The
   * main input is always the value piped in on stdin (like a Unix command's
   * stdin), so the main arg always declares a stdin source carrying `in=`.
   * Its DECLARED slot URN may differ from that stdin URN (e.g. a `file-path`
   * slot whose piped content is a `pdf-stream`) — the stdin URN, not the
   * slot URN, is `in=`. The main input may ALSO be delivered by
   * position/cli-flag, but stdin is the defining route. Compared by
   * tagged-URN equivalence, never as strings.
   * Mirrors Rust: CapArg::is_main_input(&in_spec)
   * @param {MediaUrn|string} inSpec - The cap URN's in= spec (parsed if given as string)
   * @returns {boolean} True if this arg is the cap's main input
   */
  isMainInput(inSpec) {
    const spec = inSpec instanceof MediaUrn ? inSpec : MediaUrn.fromString(inSpec);
    return this.sources.some(s => {
      if (s.stdin === null) return false;
      try {
        return MediaUrn.fromString(s.stdin).isEquivalent(spec);
      } catch (_) {
        return false;
      }
    });
  }

  /**
   * Check if this argument has a position source
   * @returns {boolean} True if has position source
   */
  hasPositionSource() {
    return this.sources.some(s => s.position !== null);
  }

  /**
   * Get the position if present
   * @returns {number|null} The position or null
   */
  getPosition() {
    const posSource = this.sources.find(s => s.position !== null);
    return posSource ? posSource.position : null;
  }

  /**
   * Check if this argument has a cli_flag source
   * @returns {boolean} True if has cli_flag source
   */
  hasCliFlagSource() {
    return this.sources.some(s => s.cli_flag !== null);
  }

  /**
   * Get the cli_flag if present
   * @returns {string|null} The cli_flag or null
   */
  getCliFlag() {
    const flagSource = this.sources.find(s => s.cli_flag !== null);
    return flagSource ? flagSource.cli_flag : null;
  }
}

/**
 * One output of a cap. A cap declares one per value it produces; exactly one
 * is the main one, whose media URN is the cap URN's `out=` (RULE21).
 */
class CapOutput {
  /**
   * @param {string} mediaUrn - The output's media URN: its identity
   * @param {string} name - The label a machine takes this output by: unique
   *   among the cap's outputs (RULE19). A label only.
   * @param {string} outputDescription - What the output is
   * @param {Object} options - Optional fields: metadata, is_sequence, streaming, optional, carries
   */
  constructor(mediaUrn, name, outputDescription, options = {}) {
    if (typeof name !== 'string') {
      throw new Error(`a cap output's name is a string, not ${JSON.stringify(name)}`);
    }
    this.media_urn = mediaUrn;
    this.name = name;
    this.output_description = (typeof outputDescription === 'string') ? outputDescription : '';
    this.metadata = options.metadata !== undefined ? options.metadata : null;
    this.is_sequence = options.is_sequence === true;
    // MAY be emitted without a length promise (unbounded).
    this.streaming = options.streaming === true;
    // The cap may end without producing this output. What needs it is then
    // skipped.
    this.optional = options.optional === true;
    // What the output carries when that is not its own media URN:
    // OUTPUT_CARRIES_INPUT or null. Only an output other than the main one,
    // of a cap that takes an input, may declare it (RULE22).
    const carries = (options.carries !== undefined && options.carries !== null) ? options.carries : null;
    if (carries !== null && carries !== OUTPUT_CARRIES_INPUT) {
      throw new Error(
        `cap output carries ${JSON.stringify(carries)}: an output carries its own type, or '${OUTPUT_CARRIES_INPUT}'`
      );
    }
    this.carries = carries;
  }

  /**
   * Parse from JSON, refusing unknown keys for the same reason as
   * `CapArg.fromJSON`: an unknown key is a newer fabric.
   * @param {Object} json
   * @returns {CapOutput}
   */
  static fromJSON(json) {
    refuseUnknownDefinitionKeys(json, CAP_OUTPUT_KEYS, 'cap output');
    requireDefinitionName(json, 'cap output');
    return new CapOutput(json.media_urn, json.name, json.output_description, {
      metadata: json.metadata,
      is_sequence: json.is_sequence,
      streaming: json.streaming,
      optional: json.optional,
      carries: json.carries
    });
  }

  toJSON() {
    const result = {
      media_urn: this.media_urn,
      name: this.name,
      output_description: this.output_description,
      optional: this.optional
    };
    if (this.carries !== null) result.carries = this.carries;
    if (this.metadata !== null && this.metadata !== undefined) result.metadata = this.metadata;
    if (this.is_sequence) result.is_sequence = true;
    if (this.streaming) result.streaming = true;
    return result;
  }

  /** The label a machine takes this output by. */
  getName() {
    return this.name;
  }

  _with(changes) {
    return new CapOutput(this.media_urn, this.name, this.output_description, {
      metadata: this.metadata,
      is_sequence: this.is_sequence,
      streaming: this.streaming,
      optional: this.optional,
      carries: this.carries,
      ...changes
    });
  }

  /**
   * This output, declared optional or not. The output it is made from is not
   * changed.
   * @param {boolean} optional
   * @returns {CapOutput}
   */
  asOptional(optional) {
    return this._with({ optional: optional === true });
  }

  /**
   * This output, declared to carry the main input's type unchanged.
   * @returns {CapOutput}
   */
  carryingInput() {
    return this._with({ carries: OUTPUT_CARRIES_INPUT });
  }
}

/**
 * Capability definition class
 */
class Cap {
  /**
   * Create a new capability
   * @param {CapUrn} urn - The capability URN
   * @param {string} title - The human-readable title (required)
   * @param {string} command - The command string
   * @param {string|null} capDescription - Optional short plain-text description
   * @param {Object} metadata - Optional metadata object
   * @param {Object|null} metadataJson - Optional arbitrary metadata as JSON object
   * @param {string|null} documentation - Optional long-form markdown documentation. Rendered in capability info panels, the cap navigator, capdag-dot-com, and anywhere else a rich-text explanation of the cap is useful.
   */
  constructor(urn, title, aliases, capDescription = null, metadata = {}, metadataJson = null, documentation = null) {
    if (!(urn instanceof CapUrn)) {
      throw new Error('URN must be a CapUrn instance');
    }
    if (!title || typeof title !== 'string') {
      throw new Error('Title is required and must be a string');
    }
    if (!Array.isArray(aliases) || aliases.length === 0) {
      throw new Error('Aliases are required and must be a non-empty array');
    }

    this.urn = urn;
    this.version = 0;
    this.title = title;
    this.aliases = aliases;
    this.is_abstract = false;
    this.cap_description = capDescription;
    // Only what is specific to this cap: what the dims it was built from mean
    // is documented with each dim (see `dims`).
    this.documentation = documentation;
    // The dims this cap was built from, and the value chosen from each
    // (Array of DimRef), in the order its source references them. Each dim is
    // published on its own (`FabricRegistryClient.getDim`) with its
    // documentation and each value's; a reader shows that beside
    // `documentation`. Empty when the cap was built from no dim. Descriptive
    // only: matching and dispatch never read it.
    this.dims = [];
    this.metadata = metadata || {};
    this.args = [];  // Array of CapArg - unified argument format
    // Every output the cap declares (Array of CapOutput). Exactly one is the
    // main one, whose media URN is the cap URN's `out=`; a cap whose `out=`
    // is media:void declares none (RULE21).
    this.outputs = [];
    this.metadata_json = metadataJson;
    this.registered_by = null;  // Registration attribution
    this.supported_model_types = [];  // Model types this cap supports (omitted when empty)
  }

  /**
   * The cap's model-spec argument: the one whose media URN conforms to
   * MEDIA_MODEL_SPEC, or null when the cap takes no model spec. A cap that
   * declares two is an error naming it.
   * @returns {CapArg|null}
   */
  modelSpecArg() {
    const modelSpec = MediaUrn.fromString(MEDIA_MODEL_SPEC);
    let found = null;
    for (const arg of this.args) {
      if (!MediaUrn.fromString(arg.media_urn).conformsTo(modelSpec)) continue;
      if (found !== null) {
        throw new Error(`cap '${this.urn}' declares two model-spec arguments, '${found.media_urn}' and '${arg.media_urn}'`);
      }
      found = arg;
    }
    return found;
  }

  /**
   * The model a run of this cap uses when none is named: its model-spec
   * argument's default_value, the value a run applies. null when the cap takes
   * no model spec, or its model-spec argument declares no default.
   * @returns {string|null}
   */
  defaultModelSpec() {
    const arg = this.modelSpecArg();
    if (arg === null || arg.default_value === null || arg.default_value === undefined) return null;
    if (typeof arg.default_value !== 'string') {
      throw new Error(`cap '${this.urn}' model-spec argument '${arg.media_urn}' declares a default that is not a string`);
    }
    return arg.default_value;
  }

  /**
   * Get the long-form markdown documentation, if any.
   * @returns {string|null}
   */
  getDocumentation() {
    return this.documentation;
  }

  /**
   * Set the long-form markdown documentation.
   * @param {string|null} documentation
   */
  setDocumentation(documentation) {
    this.documentation = (typeof documentation === 'string' && documentation.length > 0)
      ? documentation
      : null;
  }

  /**
   * Clear the long-form markdown documentation.
   */
  clearDocumentation() {
    this.documentation = null;
  }

  /**
   * Get the media type expected for stdin (derived from args with stdin source)
   * @returns {string|null} The media URN for stdin, or null if cap doesn't accept stdin
   */
  stdinMediaType() {
    return this.getStdinMediaUrn();
  }

  /**
   * Get the stdin media URN from args
   * @returns {string|null} The stdin media URN or null if no arg accepts stdin
   */
  getStdinMediaUrn() {
    for (const arg of this.args) {
      const stdinUrn = arg.getStdinMediaUrn();
      if (stdinUrn) return stdinUrn;
    }
    return null;
  }

  /**
   * Check if this cap accepts stdin input
   * @returns {boolean} True if any arg has a stdin source
   */
  acceptsStdin() {
    return this.getStdinMediaUrn() !== null;
  }

  /**
   * Get the URN as a string
   * @returns {string} The URN string representation
   */
  urnString() {
    return this.urn.toString();
  }

  /**
   * Whether this capability, as a candidate, can serve the request
   * (CapUrn.isDispatchable).
   * @param {string} request - The request string
   * @returns {boolean} Whether this capability serves the request
   */
  acceptsRequest(request) {
    const requestUrn = CapUrn.fromString(request);
    return this.urn.isDispatchable(requestUrn);
  }

  /**
   * Check if this capability is more specific than another
   * @param {Cap} other - The other capability
   * @returns {boolean} Whether this capability is more specific
   */
  isMoreSpecificThan(other) {
    if (!other) return true;
    return this.urn.isMoreSpecificThan(other.urn);
  }

  /**
   * Get metadata value by key
   * @param {string} key - The metadata key
   * @returns {string|undefined} The metadata value
   */
  getMetadata(key) {
    return this.metadata[key];
  }

  /**
   * Set metadata value
   * @param {string} key - The metadata key
   * @param {string} value - The metadata value
   */
  setMetadata(key, value) {
    this.metadata[key] = value;
  }

  /**
   * Remove metadata value
   * @param {string} key - The metadata key to remove
   * @returns {boolean} Whether the key existed
   */
  removeMetadata(key) {
    const existed = this.metadata.hasOwnProperty(key);
    delete this.metadata[key];
    return existed;
  }

  /**
   * Check if this capability has specific metadata
   * @param {string} key - The metadata key
   * @returns {boolean} Whether the metadata exists
   */
  hasMetadata(key) {
    return this.metadata.hasOwnProperty(key);
  }

  /**
   * Add an argument
   * @param {CapArg} arg - The argument to add
   */
  addArg(arg) {
    this.args.push(arg);
  }

  /**
   * Get all required arguments
   * @returns {Array<CapArg>} Required arguments
   */
  getRequiredArgs() {
    return this.args.filter(arg => arg.required);
  }

  /**
   * Get all optional arguments
   * @returns {Array<CapArg>} Optional arguments
   */
  getOptionalArgs() {
    return this.args.filter(arg => !arg.required);
  }

  /**
   * Find argument by media_urn
   * @param {string} mediaUrn - The media URN to search for
   * @returns {CapArg|null} The argument or null
   */
  findArgByMediaUrn(mediaUrn) {
    return this.args.find(arg => arg.media_urn === mediaUrn) || null;
  }

  /**
   * The argument a machine names (`name = source`).
   * @param {string} name
   * @returns {CapArg|null}
   */
  argNamed(name) {
    return this.args.find(arg => arg.name === name) || null;
  }

  /**
   * Every output the cap declares.
   * @returns {Array<CapOutput>}
   */
  getOutputs() {
    return this.outputs;
  }

  /**
   * The main output: the one whose media URN is the cap URN's `out=`, by
   * tagged-URN equivalence. Null for a cap whose `out=` is media:void, which
   * declares none (RULE21).
   * @returns {CapOutput|null}
   */
  mainOutput() {
    return this.outputByUrn(this.urn.getOutSpec());
  }

  /**
   * The main input argument: the one whose stdin source is equivalent to the
   * cap URN's `in=`. Null for a void-input or argless cap.
   * Mirrors Rust: Cap::main_input_arg
   * @returns {CapArg|null}
   */
  mainInputArg() {
    const inSpec = MediaUrn.fromString(this.urn.getInSpec());
    return this.args.find(arg => arg.isMainInput(inSpec)) || null;
  }

  /**
   * The output a media URN identifies, by tagged-URN equivalence.
   * @param {string} mediaUrn
   * @returns {CapOutput|null}
   */
  outputByUrn(mediaUrn) {
    let wanted;
    try {
      wanted = MediaUrn.fromString(mediaUrn);
    } catch (_) {
      return null;
    }
    for (const output of this.outputs) {
      try {
        if (MediaUrn.fromString(output.media_urn).isEquivalent(wanted)) return output;
      } catch (_) {
        continue;
      }
    }
    return null;
  }

  /**
   * The output a machine names (`name = node`).
   * @param {string} name
   * @returns {CapOutput|null}
   */
  outputNamed(name) {
    return this.outputs.find(output => output.name === name) || null;
  }

  /**
   * Replace the outputs this cap declares.
   * @param {Array<CapOutput>} outputs
   */
  setOutputs(outputs) {
    this.outputs = [...outputs];
  }

  /**
   * Declare one more output.
   * @param {CapOutput} output
   */
  addOutput(output) {
    if (!(output instanceof CapOutput)) {
      throw new Error('an output of a cap is a CapOutput');
    }
    this.outputs.push(output);
  }

  /**
   * Get metadata JSON
   * @returns {Object|null} The metadata JSON
   */
  getMetadataJSON() {
    return this.metadata_json;
  }

  /**
   * Set metadata JSON
   * @param {Object} metadata - The metadata JSON object
   */
  setMetadataJSON(metadata) {
    this.metadata_json = metadata;
  }

  /**
   * Clear metadata JSON
   */
  clearMetadataJSON() {
    this.metadata_json = null;
  }

  /**
   * Check if this capability equals another
   * Compares all fields to match Rust reference implementation
   * @param {Cap} other - The other capability
   * @returns {boolean} Whether the capabilities are equal
   */
  equals(other) {
    if (!other || !(other instanceof Cap)) {
      return false;
    }

    return this.urn.equals(other.urn) &&
           this.title === other.title &&
           JSON.stringify([...this.aliases].sort()) === JSON.stringify([...other.aliases].sort()) &&
           this.is_abstract === other.is_abstract &&
           this.cap_description === other.cap_description &&
           this.documentation === other.documentation &&
           JSON.stringify(this.dims.map(d => d.toJSON())) === JSON.stringify(other.dims.map(d => d.toJSON())) &&
           JSON.stringify(this.metadata) === JSON.stringify(other.metadata) &&
           JSON.stringify(this.args.map(a => a.toJSON())) === JSON.stringify(other.args.map(a => a.toJSON())) &&
           JSON.stringify(this.outputs.map(o => o.toJSON())) === JSON.stringify(other.outputs.map(o => o.toJSON())) &&
           JSON.stringify(this.metadata_json) === JSON.stringify(other.metadata_json) &&
           JSON.stringify(this.registered_by) === JSON.stringify(other.registered_by) &&
           JSON.stringify(this.supported_model_types) === JSON.stringify(other.supported_model_types);
  }

  /**
   * Convert to JSON representation
   * @returns {Object} JSON representation
   */
  toJSON() {
    const result = {
      urn: this.urn.toString(),
      title: this.title,
      aliases: this.aliases,
      cap_description: this.cap_description,
      metadata: this.metadata,
      args: this.args.map(a => a.toJSON()),
      outputs: this.outputs.map(o => o.toJSON())
    };

    if (this.version !== 0) {
      result.version = this.version;
    }

    if (this.is_abstract) {
      result.abstract = true;
    }

    // Long-form markdown documentation. Only emitted when set, to match
    // the Rust serializer which skips this field when None.
    if (typeof this.documentation === 'string' && this.documentation.length > 0) {
      result.documentation = this.documentation;
    }

    // Emit `dims` only when the cap was built from some; absent means none,
    // exactly as the registry publishes it.
    if (this.dims.length > 0) {
      result.dims = this.dims.map(d => d.toJSON());
    }

    if (this.metadata_json !== null && this.metadata_json !== undefined) {
      result.metadata_json = this.metadata_json;
    }

    // supported_model_types: omit when empty, matching Rust skip_serializing_if = is_empty
    if (Array.isArray(this.supported_model_types) && this.supported_model_types.length > 0) {
      result.supported_model_types = this.supported_model_types;
    }

    return result;
  }

  /**
   * Create a capability from JSON representation
   * @param {Object} json - The JSON data
   * @returns {Cap} The capability instance
   */
  static fromJSON(json) {
    // URN must be a string in canonical format
    if (typeof json.urn !== 'string') {
      throw new Error("URN must be a string in canonical format (e.g., 'cap:in=\"media:...\";op=...;out=\"media:...\"')");
    }
    const urn = CapUrn.fromString(json.urn);

    const documentation = (typeof json.documentation === 'string' && json.documentation.length > 0)
      ? json.documentation
      : null;
    if (!Array.isArray(json.aliases) || json.aliases.length === 0) {
      throw new Error(`cap '${json.urn}' must declare at least one alias (the 'aliases' field is required and non-empty)`);
    }
    // RULE13: each alias is a name as written, never lowered.
    for (const alias of json.aliases) {
      if (typeof alias !== 'string' || !/^[a-z0-9._-]+$/.test(alias)) {
        throw new Error(`RULE13: Capability '${urn.toString()}' has alias '${alias}', which is not lowercase [a-z0-9._-]+`);
      }
    }
    const cap = new Cap(urn, json.title, json.aliases, json.cap_description, json.metadata, json.metadata_json, documentation);
    cap.is_abstract = json.abstract === true;
    cap.version = (typeof json.version === 'number' && json.version !== 0) ? json.version : 0;
    // A dim is named at most once: a definition cannot have been built with
    // two values of one dim.
    cap.dims = dimRefsFromJSON(json.dims, `cap '${urn}'`);
    // Parse args (new format)
    if (json.args && Array.isArray(json.args)) {
      cap.args = json.args.map(a => CapArg.fromJSON(a));
    } else {
      cap.args = [];
    }
    if (json.outputs !== undefined && json.outputs !== null) {
      if (!Array.isArray(json.outputs)) {
        throw new Error(`cap '${json.urn}': 'outputs' is a list of outputs`);
      }
      cap.outputs = json.outputs.map(o => CapOutput.fromJSON(o));
    }
    cap.registered_by = json.registered_by ? RegisteredBy.fromJSON(json.registered_by) : null;
    cap.supported_model_types = Array.isArray(json.supported_model_types) ? json.supported_model_types : [];
    return cap;
  }

  /**
   * Get the registration attribution
   * @returns {RegisteredBy|null} The registration attribution or null
   */
  getRegisteredBy() {
    return this.registered_by;
  }

  /**
   * Set the registration attribution
   * @param {RegisteredBy} registeredBy - The registration attribution
   */
  setRegisteredBy(registeredBy) {
    this.registered_by = registeredBy;
  }

  /**
   * Clear the registration attribution
   */
  clearRegisteredBy() {
    this.registered_by = null;
  }
}

/**
 * A cap group bundles caps and adapter URNs as an atomic registration unit.
 *
 * If any adapter in the group creates ambiguity with an already-registered
 * adapter, the entire group is rejected — none of its caps or adapters get
 * registered. Mirrors CSCapGroup / capdag::cap_group::CapGroup.
 */
class CapGroup {
  /**
   * @param {string} name - Group name (for diagnostics and error messages)
   * @param {Cap[]} caps - Caps in this group
   * @param {string[]} adapterUrns - Media URNs this group's adapter handles
   */
  constructor(name, caps = [], adapterUrns = []) {
    if (!name || typeof name !== 'string') {
      throw new Error('CapGroup name is required and must be a string');
    }
    this.name = name;
    this.caps = caps;
    this.adapter_urns = adapterUrns;
  }

  /**
   * Create a CapGroup from JSON representation
   * @param {Object} json - The JSON data
   * @returns {CapGroup} The CapGroup instance
   */
  static fromJSON(json) {
    if (!json.name) {
      throw new Error('CapGroup missing required field: name');
    }
    const caps = Array.isArray(json.caps) ? json.caps.map(c => Cap.fromJSON(c)) : [];
    const adapterUrns = Array.isArray(json.adapter_urns) ? json.adapter_urns : [];
    return new CapGroup(json.name, caps, adapterUrns);
  }

  /**
   * Convert to JSON representation
   * @returns {Object} The JSON representation
   */
  toJSON() {
    return {
      name: this.name,
      caps: this.caps.map(c => c.toJSON()),
      adapter_urns: this.adapter_urns
    };
  }
}

/**
 * Unified cap-based manifest for components (cartridges).
 *
 * `(registry_url, channel, name, version)` is the cartridge's full
 * identity — each (registry, channel) pair is an independent namespace.
 * Mirrors CSCapManifest / capdag::cap_manifest::CapManifest.
 */
/**
 * The cap groups of a manifest a cartridge advertised, as it wrote them. The
 * definitions a host is about to route by are held to the definition rules
 * here, not taken on the cartridge's word: a manifest that is no manifest, or
 * that carries a definition breaking a rule, is refused.
 * @param {string|Uint8Array|Buffer} data - The manifest's JSON text or bytes
 * @returns {Array<Object>} The manifest's cap_groups
 * @throws {ManifestLoadError}
 */
function advertisedCapGroups(data) {
  CapManifest.fromAdvertised(data);
  const text = (typeof data === 'string') ? data : new TextDecoder('utf-8', { fatal: true }).decode(data);
  return JSON.parse(text).cap_groups;
}

/**
 * The canonical Identity cap definition: the one every cartridge advertises.
 * @returns {Cap}
 */
function identityCap() {
  const cap = new Cap(
    CapUrn.fromString(CAP_IDENTITY),
    'Identity',
    ['identity'],
    'The categorical identity morphism. Echoes input as output unchanged. Mandatory in every capability set.'
  );
  cap.addArg(new CapArg('media:', 'input', true, [new ArgSource({ stdin: 'media:' })]));
  cap.addOutput(new CapOutput('media:', 'output', 'The input data, unchanged'));
  return cap;
}

/**
 * Why a manifest another program advertised was not taken: its bytes are not
 * a manifest (`unparseable`), or it parsed and a cap definition in it breaks a
 * definition rule.
 */
class ManifestLoadError extends Error {
  constructor(unparseable, reason) {
    super(unparseable ? `not a manifest: ${reason}` : `invalid cap definition: ${reason}`);
    this.name = 'ManifestLoadError';
    this.unparseable = unparseable;
    this.reason = reason;
  }
}

class CapManifest {
  /**
   * @param {string} name - Component name
   * @param {string} version - Semver version string
   * @param {string} channel - Distribution channel: 'release' or 'nightly'
   * @param {string|null} registryUrl - Verbatim registry URL, or null for dev builds
   * @param {string} description - Short plain-text description
   * @param {CapGroup[]} capGroups - Cap groups (all caps must be in a group)
   */
  constructor(name, version, channel, registryUrl, description, capGroups = []) {
    if (typeof name !== 'string') {
      throw new Error('CapManifest name is required and must be a string');
    }
    if (typeof version !== 'string') {
      throw new Error('CapManifest version is required and must be a string');
    }
    if (channel !== 'release' && channel !== 'nightly') {
      throw new Error(`CapManifest channel must be 'release' or 'nightly', got: '${channel}'`);
    }
    if (registryUrl !== null && registryUrl !== undefined && typeof registryUrl !== 'string') {
      throw new Error("CapManifest registry_url must be null (dev build) or a string");
    }
    if (typeof description !== 'string') {
      throw new Error('CapManifest description is required and must be a string');
    }

    this.name = name;
    this.version = version;
    this.channel = channel;
    this.registry_url = registryUrl !== undefined ? registryUrl : null;
    this.description = description;
    this.cap_groups = capGroups;
    this.author = null;
    this.page_url = null;
  }

  /**
   * Returns all caps flattened across all cap groups.
   * @returns {Cap[]}
   */
  allCaps() {
    return this.cap_groups.flatMap(g => g.caps);
  }

  /**
   * Hold every definition in the manifest to the definition rules
   * (RULE1-RULE22). Throws naming the cap and the rule.
   */
  validateDefinitions() {
    for (const cap of this.allCaps()) {
      validateCapDefinition(cap);
    }
  }

  /**
   * Validate this manifest: it has CAP_IDENTITY, and every definition in it,
   * in any group, passes the definition rules. Identity alone being present
   * is not enough. Throws naming what is wrong.
   */
  validate() {
    const identity = CapUrn.fromString(CAP_IDENTITY);
    if (!this.allCaps().some(cap => cap.urn.isEquivalent(identity))) {
      throw new Error(`Manifest missing required CAP_IDENTITY (${CAP_IDENTITY})`);
    }
    this.validateDefinitions();
  }

  /**
   * Take a manifest another program advertised: parse it and hold every
   * definition in it to the definition rules, in one step. The two refusals
   * are told apart (`ManifestLoadError.unparseable`): bytes that are no
   * manifest, and a manifest with a definition that breaks a rule.
   * @param {string|Uint8Array|Buffer} data - The manifest's JSON text or bytes
   * @returns {CapManifest}
   * @throws {ManifestLoadError}
   */
  static fromAdvertised(data) {
    let manifest;
    try {
      const text = (typeof data === 'string') ? data : new TextDecoder('utf-8', { fatal: true }).decode(data);
      manifest = CapManifest.fromJSON(JSON.parse(text));
    } catch (error) {
      throw new ManifestLoadError(true, error.message);
    }
    try {
      manifest.validateDefinitions();
    } catch (error) {
      throw new ManifestLoadError(false, error.message);
    }
    return manifest;
  }

  /**
   * Create a CapManifest from JSON / dictionary representation.
   *
   * `registry_url` must be present as a key; it may be `null` (dev build)
   * or a non-empty string (registry build). A missing key is a hard parse
   * error so old-schema payloads never silently pass.
   *
   * @param {Object} json - The JSON data
   * @returns {CapManifest} The CapManifest instance
   * @throws {Error} If required fields are missing or invalid
   */
  static fromJSON(json) {
    if (json === null || typeof json !== 'object' || Array.isArray(json)) throw new Error('CapManifest must be a JSON object');
    if (!Object.prototype.hasOwnProperty.call(json, 'name')) throw new Error('CapManifest missing required field: name');
    if (!Object.prototype.hasOwnProperty.call(json, 'version')) throw new Error('CapManifest missing required field: version');
    if (!Object.prototype.hasOwnProperty.call(json, 'channel')) throw new Error('CapManifest missing required field: channel');
    if (!Object.prototype.hasOwnProperty.call(json, 'description')) throw new Error('CapManifest missing required field: description');
    if (!Array.isArray(json.cap_groups)) throw new Error('CapManifest missing required field: cap_groups');

    // registry_url must be present as a key (may be null for dev builds)
    if (!Object.prototype.hasOwnProperty.call(json, 'registry_url')) {
      throw new Error(
        'CapManifest missing required field: registry_url. ' +
        'It must be present with value null for dev builds or a URL string for registry builds.'
      );
    }

    if (json.channel !== 'release' && json.channel !== 'nightly') {
      throw new Error(`CapManifest channel must be 'release' or 'nightly', got: '${json.channel}'`);
    }

    const registryUrl = (json.registry_url !== null && json.registry_url !== undefined)
      ? json.registry_url
      : null;

    if (registryUrl !== null && typeof registryUrl !== 'string') {
      throw new Error("CapManifest registry_url must be null or a string");
    }

    const capGroups = json.cap_groups.map(g => CapGroup.fromJSON(g));
    const manifest = new CapManifest(
      json.name,
      json.version,
      json.channel,
      registryUrl,
      json.description,
      capGroups
    );

    if (Object.prototype.hasOwnProperty.call(json, 'author')) {
      if (typeof json.author !== 'string') {
        throw new Error('CapManifest author must be a string when present');
      }
      manifest.author = json.author;
    }
    if (Object.prototype.hasOwnProperty.call(json, 'page_url')) {
      if (typeof json.page_url !== 'string') {
        throw new Error('CapManifest page_url must be a string when present');
      }
      manifest.page_url = json.page_url;
    }

    return manifest;
  }

  /**
   * Convert to JSON representation
   * @returns {Object} The JSON representation
   */
  toJSON() {
    const result = {
      name: this.name,
      version: this.version,
      channel: this.channel,
      registry_url: this.registry_url,
      description: this.description,
      cap_groups: this.cap_groups.map(g => g.toJSON())
    };
    if (this.author !== null && this.author !== undefined) result.author = this.author;
    if (this.page_url !== null && this.page_url !== undefined) result.page_url = this.page_url;
    return result;
  }
}

/**
 * Helper functions for creating capabilities
 */
function createCap(urn, title, aliases) {
  return new Cap(urn, title, aliases);
}

function createCapWithDescription(urn, title, aliases, description) {
  return new Cap(urn, title, aliases, description);
}

function createCapWithMetadata(urn, title, aliases, metadata) {
  return new Cap(urn, title, aliases, null, metadata);
}

function createCapWithDescriptionAndMetadata(urn, title, aliases, description, metadata) {
  return new Cap(urn, title, aliases, description, metadata);
}

// ============================================================================
// VALIDATION SYSTEM
// ============================================================================

/**
 * Why one media definition refuses a value: the definition, and the schema
 * errors or the validation rule the value broke.
 */
class MediaDefRefusal {
  /**
   * @param {'schema'|'rule'} kind
   * @param {string} mediaUrn - The URN of the definition that refused the value
   * @param {{schemaErrors?: string[], validationRule?: string}} why
   */
  constructor(kind, mediaUrn, why) {
    if (kind !== 'schema' && kind !== 'rule') throw new Error(`a media def refusal is of its schema or of a rule, not '${kind}'`);
    this.kind = kind;
    this.mediaUrn = mediaUrn;
    if (kind === 'schema') this.schemaErrors = why.schemaErrors;
    else this.validationRule = why.validationRule;
  }

  /** The value does not match the definition's JSON schema. */
  static schema(mediaUrn, schemaErrors) {
    return new MediaDefRefusal('schema', mediaUrn, { schemaErrors });
  }

  /** The value breaks one of the definition's validation rules. */
  static rule(mediaUrn, validationRule) {
    return new MediaDefRefusal('rule', mediaUrn, { validationRule });
  }

  toString() {
    return this.kind === 'schema'
      ? `media def '${this.mediaUrn}' schema: ${this.schemaErrors.join(', ')}`
      : `media def '${this.mediaUrn}' rule '${this.validationRule}'`;
  }
}

function joinRefusals(refusals) {
  return refusals.map(refusal => refusal.toString()).join('; ');
}

/**
 * Validation error types with descriptive failure information.
 *
 * `InvalidArgumentType` and `InvalidOutputType`: the value given an argument,
 * or a cap's output, is no value of its type — no definition of a shape of
 * its media URN takes it. `details.refusals` holds each definition's
 * refusal (MediaDefRefusal), one for every shape.
 */
class ValidationError extends Error {
  constructor(type, capUrn, details = {}) {
    const message = ValidationError.formatMessage(type, capUrn, details);
    super(message);
    this.name = 'ValidationError';
    this.type = type;
    this.capUrn = capUrn;
    this.details = details;
  }

  static formatMessage(type, capUrn, details) {
    switch (type) {
      case 'UnknownCap':
        return `Unknown cap '${capUrn}' - cap not registered or advertised`;
      case 'MissingRequiredArgument':
        return `Cap '${capUrn}' requires argument '${details.argumentName}' but it was not provided`;
      case 'UnknownArgument':
        return `Cap '${capUrn}' does not accept argument '${details.argumentName}' - check capability definition for valid arguments`;
      case 'InvalidArgumentType':
        return `Cap '${capUrn}' argument '${details.argumentName}' expects media '${details.expectedMediaDef}', and the value ${JSON.stringify(details.actualValue)} is a value of none of its definitions: ${joinRefusals(details.refusals)}`;
      case 'InvalidOutputType':
        return `Cap '${capUrn}' output expects media '${details.expectedMediaDef}', and the value ${JSON.stringify(details.actualValue)} is a value of none of its definitions: ${joinRefusals(details.refusals)}`;
      case 'InvalidCapSchema':
        return `Cap '${capUrn}' has invalid schema: ${details.issue}`;
      case 'TooManyArguments':
        return `Cap '${capUrn}' expects at most ${details.maxExpected} arguments but received ${details.actualCount}`;
      case 'JsonParseError':
        return `Cap '${capUrn}' JSON parsing failed: ${details.error}`;
      case 'SchemaValidationFailed':
        return `Cap '${capUrn}' schema validation failed for '${details.fieldName}': ${details.schemaErrors}`;
      default:
        return `Cap validation error: ${type}`;
    }
  }
}

/**
 * Hold a whole definition to the definition rules (RULE1-RULE22): its
 * arguments, then its outputs. A definition is held to them wherever it
 * crosses from one program to another.
 * @param {Cap} cap - The capability to validate
 * @throws {ValidationError} If any rule is broken
 */
function validateCapDefinition(cap) {
  validateCapArgs(cap);
  validateCapOutputs(cap);
}

/**
 * Enforce the rules on a cap's outputs.
 *
 * - RULE19: Output names: required, well-formed, unique
 * - RULE20: No duplicate output media_urns
 * - RULE21: Exactly one main output, matching out= (none when out= is media:void)
 * - RULE22: What an output carries
 * @param {Cap} cap - The capability to validate
 * @throws {ValidationError} If any rule is broken
 */
function validateCapOutputs(cap) {
  const capUrn = cap.urnString();
  const refuse = issue => new ValidationError('InvalidCapSchema', capUrn, { issue });

  const voidMedia = MediaUrn.fromString(MEDIA_VOID);
  let outMedia;
  try {
    outMedia = MediaUrn.fromString(cap.urn.getOutSpec());
  } catch (e) {
    throw refuse(`RULE21: Failed to parse out= spec: ${e.message}`);
  }
  let inMedia;
  try {
    inMedia = MediaUrn.fromString(cap.urn.getInSpec());
  } catch (e) {
    throw refuse(`RULE22: Failed to parse in= spec: ${e.message}`);
  }
  const outIsVoid = outMedia.isEquivalent(voidMedia);
  const inIsVoid = inMedia.isEquivalent(voidMedia);
  const outputs = cap.getOutputs();

  // RULE19: names
  const named = [];
  for (const output of outputs) {
    if (!output.name) {
      throw refuse(`RULE19: Output '${output.media_urn}' has no name`);
    }
    if (!isValidDefinitionName(output.name)) {
      throw refuse(`RULE19: Output name '${output.name}' is not a valid name`);
    }
    const seen = named.find(other => other.name === output.name);
    if (seen) {
      throw refuse(
        `RULE19: Outputs '${seen.media_urn}' and '${output.media_urn}' share the name '${output.name}'`
      );
    }
    named.push(output);
  }

  // RULE20: identities, compared as media URNs (tag order is not identity)
  const identities = [];
  for (const output of outputs) {
    let outputUrn;
    try {
      outputUrn = MediaUrn.fromString(output.media_urn);
    } catch (e) {
      throw refuse(`RULE20: Output media_urn '${output.media_urn}' is not a media URN: ${e.message}`);
    }
    if (identities.some(seen => seen.isEquivalent(outputUrn))) {
      throw refuse(`RULE20: Duplicate output media_urn '${output.media_urn}'`);
    }
    identities.push(outputUrn);
  }

  // RULE21: the main output
  if (outIsVoid) {
    if (outputs.length > 0) {
      throw refuse(`RULE21: out= is 'media:void' but ${outputs.length} output(s) are declared`);
    }
    return;
  }
  const main = [];
  identities.forEach((identity, index) => {
    if (identity.isEquivalent(outMedia)) main.push(index);
  });
  if (main.length !== 1) {
    throw refuse(
      `RULE21: out= is '${cap.urn.getOutSpec()}' but ${main.length} outputs are equivalent to it; exactly one must be`
    );
  }

  // RULE22: what an output carries
  outputs.forEach((output, index) => {
    if (output.carries === null) return;
    if (index === main[0]) {
      throw refuse(`RULE22: The main output '${output.media_urn}' declares carries`);
    }
    if (inIsVoid) {
      throw refuse(`RULE22: Output '${output.media_urn}' carries the input but the cap takes none`);
    }
  });
}

/**
 * Enforce structural rules on a cap's argument definitions. Every rule is
 * raised under the number the reference raises it under: a number names one
 * rule.
 *
 * - RULE1: No duplicate media_urns
 * - RULE2: sources must not be empty
 * - RULE3: At most one arg declares a stdin source
 * - RULE4: No arg may specify same source type more than once
 * - RULE5: No two args may have same position
 * - RULE6: Positions must be sequential (0-based, no gaps)
 * - RULE7: No arg may have both position and cli_flag
 * - RULE9: No two args may have same cli_flag
 * - RULE10: Reserved cli_flags cannot be used
 * - RULE14: Only the main input argument may declare streaming=true
 * - RULE15: The main input matches in= (void input declares no stdin; any
 *   other declares one, equivalent to in=)
 * - RULE17: Argument names: required, well-formed, unique
 * - RULE18: `accepts` only without a stdin source
 * @param {Cap} cap - The capability to validate
 * @throws {ValidationError} If any validation rule is violated
 */
function validateCapArgs(cap) {
  const capUrn = cap.urnString();
  const args = cap.args;

  // RULE1: No duplicate media_urns (using string comparison for now)
  const mediaUrns = new Set();
  for (const arg of args) {
    if (mediaUrns.has(arg.media_urn)) {
      throw new ValidationError('InvalidCapSchema', capUrn, {
        issue: `RULE1: Duplicate media_urn '${arg.media_urn}'`
      });
    }
    mediaUrns.add(arg.media_urn);
  }

  // RULE2: sources must not be null or empty
  for (const arg of args) {
    if (!arg.sources || arg.sources.length === 0) {
      throw new ValidationError('InvalidCapSchema', capUrn, {
        issue: `RULE2: Argument '${arg.media_urn}' has empty sources`
      });
    }
  }

  // Collect stdin URNs, positions, and cli_flags for cross-arg validation
  const stdinUrns = [];
  const positions = [];
  const cliFlags = [];

  for (const arg of args) {
    const sourceTypes = new Set();
    let hasPosition = false;
    let hasCliFlag = false;

    for (const source of arg.sources) {
      const sourceType = source.getType();

      // RULE4: No arg may specify same source type more than once
      if (sourceTypes.has(sourceType)) {
        throw new ValidationError('InvalidCapSchema', capUrn, {
          issue: `RULE4: Argument '${arg.media_urn}' has duplicate source type '${sourceType}'`
        });
      }
      sourceTypes.add(sourceType);

      if (source.stdin !== null) {
        stdinUrns.push(source.stdin);
      }
      if (source.position !== null) {
        hasPosition = true;
        positions.push({ position: source.position, mediaUrn: arg.media_urn });
      }
      if (source.cli_flag !== null) {
        hasCliFlag = true;
        cliFlags.push({ flag: source.cli_flag, mediaUrn: arg.media_urn });

        // RULE10: Reserved cli_flags
        if (RESERVED_CLI_FLAGS.includes(source.cli_flag)) {
          throw new ValidationError('InvalidCapSchema', capUrn, {
            issue: `RULE10: Argument '${arg.media_urn}' uses reserved cli_flag '${source.cli_flag}'`
          });
        }
      }
    }

    // RULE7: No arg may have both position and cli_flag
    if (hasPosition && hasCliFlag) {
      throw new ValidationError('InvalidCapSchema', capUrn, {
        issue: `RULE7: Argument '${arg.media_urn}' has both position and cli_flag sources`
      });
    }
  }

  // RULE3: At most one arg declares a stdin source. `stdin` is a command
  // line's one piped input, and the arg that declares it is the main input.
  const stdinArgs = args.filter(arg => arg.hasStdinSource()).map(arg => arg.media_urn);
  if (stdinArgs.length > 1) {
    throw new ValidationError('InvalidCapSchema', capUrn, {
      issue: `RULE3: Arguments '${stdinArgs[0]}' and '${stdinArgs[1]}' both declare a stdin source; a cap has one main input`
    });
  }

  // RULE17: names
  const named = [];
  for (const arg of args) {
    if (!arg.name) {
      throw new ValidationError('InvalidCapSchema', capUrn, {
        issue: `RULE17: Argument '${arg.media_urn}' has no name`
      });
    }
    if (!isValidDefinitionName(arg.name)) {
      throw new ValidationError('InvalidCapSchema', capUrn, {
        issue: `RULE17: Argument name '${arg.name}' is not a valid name`
      });
    }
    const seen = named.find(other => other.name === arg.name);
    if (seen) {
      throw new ValidationError('InvalidCapSchema', capUrn, {
        issue: `RULE17: Arguments '${seen.media_urn}' and '${arg.media_urn}' share the name '${arg.name}'`
      });
    }
    named.push(arg);
  }

  // RULE18: an arg says what it accepts in one place.
  for (const arg of args) {
    if (arg.accepts !== null && arg.hasStdinSource()) {
      throw new ValidationError('InvalidCapSchema', capUrn, {
        issue: `RULE18: Argument '${arg.media_urn}' declares both a stdin source and accepts`
      });
    }
  }

  // RULE15: The main input matches in=. If in= is media:void, no arg may
  // have a stdin source (the cap takes no data-flow input). Otherwise exactly
  // one does (RULE3 caps it at one), and its URN is in= — compared as tagged
  // URNs, never as strings.
  let inMediaUrn;
  try {
    inMediaUrn = cap.urn.inMediaUrn();
  } catch (e) {
    throw new ValidationError('InvalidCapSchema', capUrn, {
      issue: `RULE15: Failed to parse in= spec: ${e.message}`
    });
  }
  const voidUrn = MediaUrn.fromString(MEDIA_VOID);
  const inIsVoid = inMediaUrn.isEquivalent(voidUrn);
  if (inIsVoid && stdinUrns.length > 0) {
    throw new ValidationError('InvalidCapSchema', capUrn, {
      issue: `RULE15: in= is 'media:void' but ${stdinUrns.length} arg(s) declare a stdin source`
    });
  }
  if (!inIsVoid) {
    const isIn = stdin => {
      try {
        return MediaUrn.fromString(stdin).isEquivalent(inMediaUrn);
      } catch (_) {
        return false;
      }
    };
    if (!stdinUrns.some(isIn)) {
      throw new ValidationError('InvalidCapSchema', capUrn, {
        issue: `RULE15: in= is '${cap.urn.getInSpec()}' but no arg declares a stdin source equivalent to it`
      });
    }
  }

  // RULE14: Only the main input may stream. `streaming: true` declares that
  // an argument is consumed without a length promise — a feed. Side
  // arguments (options, model specs, prompts alongside the main input) are
  // values the runtime demuxes whole; a feed there has no meaning and would
  // let an unbounded stream reach a collector that must refuse it (L16).
  for (const arg of args) {
    if (arg.streaming && !arg.isMainInput(inMediaUrn)) {
      throw new ValidationError('InvalidCapSchema', capUrn, {
        issue: `RULE14: Argument '${arg.media_urn}' declares streaming=true but is not the main input (no stdin source equivalent to in='${cap.urn.getInSpec()}') — only the main input may be consumed without a length promise`
      });
    }
  }

  // RULE5: No two args may have same position
  const positionSet = new Set();
  for (const { position, mediaUrn } of positions) {
    if (positionSet.has(position)) {
      throw new ValidationError('InvalidCapSchema', capUrn, {
        issue: `RULE5: Duplicate position ${position} in argument '${mediaUrn}'`
      });
    }
    positionSet.add(position);
  }

  // RULE6: Positions must be sequential (0-based, no gaps when aggregated)
  if (positions.length > 0) {
    const sortedPositions = [...positions].sort((a, b) => a.position - b.position);
    for (let i = 0; i < sortedPositions.length; i++) {
      if (sortedPositions[i].position !== i) {
        throw new ValidationError('InvalidCapSchema', capUrn, {
          issue: `RULE6: Position gap - expected ${i} but found ${sortedPositions[i].position}`
        });
      }
    }
  }

  // RULE9: No two args may have same cli_flag
  const flagSet = new Set();
  for (const { flag, mediaUrn } of cliFlags) {
    if (flagSet.has(flag)) {
      throw new ValidationError('InvalidCapSchema', capUrn, {
        issue: `RULE9: Duplicate cli_flag '${flag}' in argument '${mediaUrn}'`
      });
    }
    flagSet.add(flag);
  }

}

/**
 * Input argument validator
 */
class InputValidator {
  /**
   * Validate positional arguments against the cap's arguments that have a
   * position, in the order of their positions.
   *
   * @param {Cap} cap
   * @param {Array} argValues
   * @param {Array} mediaDefs - The media definitions the cap's args are
   *   resolved in (`resolveMediaUrn`): the definition of each shape of every
   *   argument's media URN.
   */
  static validatePositionalArguments(cap, argValues, mediaDefs) {
    const capUrn = cap.urnString();
    const positional = [];
    for (const arg of cap.args) {
      const source = arg.sources.find(each => each.position !== null);
      if (source !== undefined) positional.push({ arg, position: source.position });
    }
    positional.sort((a, b) => a.position - b.position);

    if (argValues.length > positional.length) {
      throw new ValidationError('TooManyArguments', capUrn, {
        maxExpected: positional.length,
        actualCount: argValues.length
      });
    }

    positional.forEach(({ arg }, index) => {
      if (index >= argValues.length) {
        if (arg.required) {
          throw new ValidationError('MissingRequiredArgument', capUrn, { argumentName: arg.name });
        }
        return;
      }
      InputValidator.validateSingleArgument(cap, arg, argValues[index], mediaDefs);
    });
  }

  /**
   * Validate named arguments, each `{ name, value }` naming a cap argument.
   *
   * @param {Cap} cap
   * @param {Array} namedArgs
   * @param {Array} mediaDefs - The media definitions the cap's args are
   *   resolved in (`resolveMediaUrn`).
   */
  static validateNamedArguments(cap, namedArgs, mediaDefs) {
    const capUrn = cap.urnString();
    const args = cap.args;

    const providedArgs = new Map();
    for (const arg of namedArgs) {
      if (typeof arg === 'object' && arg !== null && typeof arg.name === 'string' && Object.prototype.hasOwnProperty.call(arg, 'value')) {
        providedArgs.set(arg.name, arg.value);
      }
    }

    for (const argDef of args) {
      if (providedArgs.has(argDef.name)) {
        InputValidator.validateSingleArgument(cap, argDef, providedArgs.get(argDef.name), mediaDefs);
      } else if (argDef.required && argDef.sources.some(source => source.cli_flag !== null)) {
        throw new ValidationError('MissingRequiredArgument', capUrn, {
          argumentName: `${argDef.name} (expected as named argument)`
        });
      }
    }

    const knownArgNames = new Set(args.map(arg => arg.name));
    for (const providedName of providedArgs.keys()) {
      if (!knownArgNames.has(providedName)) {
        throw new ValidationError('UnknownArgument', capUrn, {
          argumentName: providedName
        });
      }
    }
  }

  /**
   * Hold `value` to the argument's media URN: the URN resolves to the
   * definition of each shape of its base, and the value is the argument's
   * when some one of them takes it (`definitionRefusal`). A value none takes
   * is refused once, with each definition's refusal.
   * @throws {ValidationError} InvalidCapSchema when the argument names no
   *   media URN, or a definition of it cannot be had or its rules cannot be
   *   applied; InvalidArgumentType when no definition takes the value
   */
  static validateSingleArgument(cap, argDef, value, mediaDefs) {
    const capUrn = cap.urnString();
    const mediaUrn = argDef.media_urn;
    if (typeof mediaUrn !== 'string' || mediaUrn.length === 0) {
      throw new ValidationError('InvalidCapSchema', capUrn, {
        issue: `argument '${argDef.name}' names no media URN, so no value of it can be validated`
      });
    }
    const definitions = definitionsOfCapMedia(capUrn, mediaUrn, `argument '${argDef.name}'`, mediaDefs);
    const refusals = refusalsOfEveryDefinition(capUrn, definitions, value);
    if (refusals !== null) {
      throw new ValidationError('InvalidArgumentType', capUrn, {
        argumentName: argDef.name,
        expectedMediaDef: mediaUrn,
        actualValue: value,
        refusals
      });
    }
  }
}

/**
 * The definitions a media URN a cap names resolves to in `mediaDefs`: the
 * definition of each shape of its base. One that cannot be had is the cap's
 * error, naming where the cap names the URN.
 */
function definitionsOfCapMedia(capUrn, mediaUrn, location, mediaDefs) {
  try {
    return resolveMediaUrn(mediaUrn, mediaDefs);
  } catch (error) {
    if (!(error instanceof MediaDefError)) throw error;
    throw new ValidationError('InvalidCapSchema', capUrn, {
      issue: `the media URN '${mediaUrn}' of ${location} cannot be resolved: ${error.message}`
    });
  }
}

/**
 * Each definition's refusal of `value`, when every one of `definitions`
 * refuses it; null when one takes it. Every definition is judged, so a
 * definition whose rules are malformed is the cap's error (InvalidCapSchema,
 * naming it) whichever definition takes the value.
 * @returns {MediaDefRefusal[]|null}
 */
function refusalsOfEveryDefinition(capUrn, definitions, value) {
  const refusals = definitions.map(definition => definitionRefusal(capUrn, definition, value));
  if (refusals.some(refusal => refusal === null)) return null;
  return refusals;
}

/**
 * Why `definition` refuses `value`: null when it takes it. The value is held
 * to the definition's JSON schema, read as Draft-07 (`heldToSchema`), then to
 * its validation rules; a definition with neither takes every value. A schema
 * that does not compile refuses every value, saying why.
 * @returns {MediaDefRefusal|null}
 * @throws {ValidationError} InvalidCapSchema when a rule cannot be applied
 * @throws {TypeError} When the value is no JSON value and the definition has
 *   a schema to hold it to
 */
function definitionRefusal(capUrn, definition, value) {
  if (definition.schema !== null && definition.schema !== undefined) {
    const judged = heldToSchema(definition.schema, schemaInstance(value));
    const schemaErrors = judged.compileError !== undefined
      ? [`Failed to compile schema: ${judged.compileError}`]
      : judged.violations;
    if (schemaErrors.length > 0) return MediaDefRefusal.schema(definition.mediaUrn, schemaErrors);
  }
  if (definition.validation === null || definition.validation === undefined) return null;
  // The decision is the media definition's (`validationViolation`), the one a
  // machine constant is held to.
  let rule;
  try {
    rule = validationViolation(definition.validation, value);
  } catch (error) {
    throw new ValidationError('InvalidCapSchema', capUrn, {
      issue: `${error.message} in media def '${definition.mediaUrn}'`
    });
  }
  return rule === null ? null : MediaDefRefusal.rule(definition.mediaUrn, rule);
}

/**
 * Output validator
 */
class OutputValidator {
  /**
   * Hold `output` to the cap's main output's media URN, as an argument's
   * value is held to its URN: it is the output's when the definition of some
   * shape of the URN's base takes it.
   *
   * @param {Cap} cap
   * @param {*} output
   * @param {Array} mediaDefs - The media definitions the cap's output is
   *   resolved in (`resolveMediaUrn`).
   * @throws {ValidationError} InvalidCapSchema when the cap has no main
   *   output or its definitions cannot be had; InvalidOutputType when no
   *   definition takes the output
   */
  static validateOutput(cap, output, mediaDefs) {
    const capUrn = cap.urnString();
    const outputDef = cap.mainOutput();
    if (outputDef === null) {
      throw new ValidationError('InvalidCapSchema', capUrn, {
        issue: 'No output definition specified'
      });
    }
    const mediaUrn = outputDef.media_urn;
    const definitions = definitionsOfCapMedia(capUrn, mediaUrn, `output '${outputDef.name}'`, mediaDefs);
    const refusals = refusalsOfEveryDefinition(capUrn, definitions, output);
    if (refusals !== null) {
      throw new ValidationError('InvalidOutputType', capUrn, {
        expectedMediaDef: mediaUrn,
        actualValue: output,
        refusals
      });
    }
  }
}

/**
 * Cap validator
 */
class CapValidator {
  /**
   * Validate cap schema
   */
  static validateCap(cap) {
    const capUrn = cap.urnString();

    // Validate basic cap structure
    if (!cap.title || typeof cap.title !== 'string') {
      throw new ValidationError('InvalidCapSchema', capUrn, {
        issue: 'Cap must have a valid title'
      });
    }

    if (!Array.isArray(cap.aliases) || cap.aliases.length === 0) {
      throw new ValidationError('InvalidCapSchema', capUrn, {
        issue: 'Cap must have at least one alias'
      });
    }

    // Validate arguments structure
    if (!Array.isArray(cap.args) || cap.args.some(arg => !(arg instanceof CapArg))) {
      throw new ValidationError('InvalidCapSchema', capUrn, {
        issue: 'Cap args must be a list of arguments'
      });
    }

    // Validate output structure
    if (!Array.isArray(cap.outputs) || cap.outputs.some(output => !(output instanceof CapOutput))) {
      throw new ValidationError('InvalidCapSchema', capUrn, {
        issue: 'Cap outputs must be a list of outputs'
      });
    }
  }
}

// ============================================================================
// CAP ARGUMENT VALUE - Unified argument type
// ============================================================================

/**
 * Result from a cap execution.
 *
 * Scalar outputs carry raw materialized bytes (e.g. UTF-8 text, raw binary).
 * List outputs carry a CBOR sequence of values, one per list item.
 * Empty represents a void cap with no output.
 */
class CapResult {
  static KIND_SCALAR = 'scalar';
  static KIND_LIST = 'list';
  static KIND_EMPTY = 'empty';

  /**
   * @param {'scalar'|'list'|'empty'} kind
   * @param {Uint8Array|null} data - Bytes for scalar or CBOR sequence for list, null for empty
   */
  constructor(kind, data = null) {
    this.kind = kind;
    this.data = data;
  }

  /** Create a CapResult carrying raw bytes (scalar output). */
  static scalar(data) {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data || []);
    return new CapResult(CapResult.KIND_SCALAR, bytes);
  }

  /** Create a CapResult carrying a CBOR sequence (list output). */
  static list(cborSequence) {
    const bytes = cborSequence instanceof Uint8Array ? cborSequence : new Uint8Array(cborSequence || []);
    return new CapResult(CapResult.KIND_LIST, bytes);
  }

  /** Create a CapResult for void caps. */
  static empty() {
    return new CapResult(CapResult.KIND_EMPTY, null);
  }

  /** Returns true if this is a scalar result. */
  isScalar() { return this.kind === CapResult.KIND_SCALAR; }

  /** Returns true if this is a list result. */
  isList() { return this.kind === CapResult.KIND_LIST; }

  /** Returns true if this is an empty result. */
  isEmpty() { return this.kind === CapResult.KIND_EMPTY; }
}

// ============================================================================

/**
 * Unified argument type - arguments are identified by media_urn.
 * The cap definition's sources specify how to extract values (stdin, position, cli_flag).
 */
class CapArgumentValue {
  /**
   * Create a new CapArgumentValue
   * @param {string} mediaUrn - Semantic identifier, e.g., "media:enc=utf8;model-spec"
   * @param {Uint8Array|Buffer} value - Value bytes (UTF-8 for text, raw for binary)
   */
  constructor(mediaUrn, value) {
    this.mediaUrn = mediaUrn;
    this.value = value instanceof Uint8Array ? value : new Uint8Array(value || []);
  }

  /**
   * Create a new CapArgumentValue from a string value
   * @param {string} mediaUrn - Semantic identifier
   * @param {string} value - String value (will be converted to UTF-8 bytes)
   * @returns {CapArgumentValue}
   */
  static fromStr(mediaUrn, value) {
    const encoder = new TextEncoder();
    return new CapArgumentValue(mediaUrn, encoder.encode(value));
  }

  /**
   * Get the value as a UTF-8 string
   * @returns {string} The value decoded as UTF-8
   */
  valueAsStr() {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    return decoder.decode(this.value);
  }
}


// ============================================================================
// CAPFAB - Directed graph of capability conversions
// ============================================================================

/**
 * An edge in the capability graph representing a conversion from one media URN to another.
 */
class CapFabEdge {
  /**
   * @param {string} fromUrn - The input media URN
   * @param {string} toUrn - The output media URN
   * @param {Cap} cap - The capability that performs this conversion
   * @param {string} registryName - The registry that provided this capability
   * @param {number} specificity - Specificity score for ranking
   */
  constructor(fromUrn, toUrn, cap, registryName, specificity) {
    this.fromUrn = fromUrn;
    this.toUrn = toUrn;
    this.cap = cap;
    this.registryName = registryName;
    this.specificity = specificity;
  }
}

/**
 * Statistics about a capability graph.
 */
class CapFabStats {
  /**
   * @param {number} nodeCount - Number of unique media URN nodes
   * @param {number} edgeCount - Number of edges (capabilities)
   * @param {number} inputUrnCount - Number of URNs that serve as inputs
   * @param {number} outputUrnCount - Number of URNs that serve as outputs
   */
  constructor(nodeCount, edgeCount, inputUrnCount, outputUrnCount) {
    this.nodeCount = nodeCount;
    this.edgeCount = edgeCount;
    this.inputUrnCount = inputUrnCount;
    this.outputUrnCount = outputUrnCount;
  }
}

/**
 * A directed graph where nodes are media URNs and edges are capabilities.
 * This graph enables discovering conversion paths between different media formats.
 */
class CapFab {
  constructor() {
    this.edges = [];
    this.outgoing = new Map();  // fromUrn -> edge indices
    this.incoming = new Map();  // toUrn -> edge indices
    this.nodes = new Set();
  }

  /**
   * Add a capability as an edge in the graph.
   * @param {Cap} cap - The capability to add
   * @param {string} registryName - The registry that provided this capability
   */
  addCap(cap, registryName) {
    const fromUrn = cap.urn.getInSpec();
    const toUrn = cap.urn.getOutSpec();
    const specificity = cap.urn.specificity();

    // Add nodes
    this.nodes.add(fromUrn);
    this.nodes.add(toUrn);

    // Create edge
    const edgeIndex = this.edges.length;
    const edge = new CapFabEdge(fromUrn, toUrn, cap, registryName, specificity);
    this.edges.push(edge);

    // Update outgoing index
    if (!this.outgoing.has(fromUrn)) {
      this.outgoing.set(fromUrn, []);
    }
    this.outgoing.get(fromUrn).push(edgeIndex);

    // Update incoming index
    if (!this.incoming.has(toUrn)) {
      this.incoming.set(toUrn, []);
    }
    this.incoming.get(toUrn).push(edgeIndex);
  }

  /**
   * Get all nodes (media URNs) in the graph.
   * @returns {Set<string>}
   */
  getNodes() {
    return new Set(this.nodes);
  }

  /**
   * Get all edges in the graph.
   * @returns {CapFabEdge[]}
   */
  getEdges() {
    return [...this.edges];
  }

  /**
   * Get all edges where the provided URN satisfies the edge's input requirement.
   * Uses conformsTo-based matching instead of exact string matching.
   * @param {string} urn - The media URN
   * @returns {CapFabEdge[]}
   */
  getOutgoing(urn) {
    // Use TaggedUrn matching: find all edges where the provided URN (instance)
    // conforms to the edge's input requirement (pattern/fromUrn)
    const providedUrn = TaggedUrn.fromString(urn);

    const edges = this.edges.filter(edge => {
      const requirementUrn = TaggedUrn.fromString(edge.fromUrn);
      return providedUrn.conformsTo(requirementUrn);
    });

    // Sort by specificity (highest first) for consistent ordering
    edges.sort((a, b) => b.specificity - a.specificity);

    return edges;
  }

  /**
   * Get all edges targeting a media URN.
   * @param {string} urn - The media URN
   * @returns {CapFabEdge[]}
   */
  getIncoming(urn) {
    const indices = this.incoming.get(urn) || [];
    return indices.map(i => this.edges[i]);
  }

  /**
   * Check if there's any direct edge from one URN to another.
   * @param {string} fromUrn - The source media URN
   * @param {string} toUrn - The target media URN
   * @returns {boolean}
   */
  hasDirectEdge(fromUrn, toUrn) {
    return this.getOutgoing(fromUrn).some(edge => edge.toUrn === toUrn);
  }

  /**
   * Get all direct edges from one URN to another, sorted by specificity (highest first).
   * @param {string} fromUrn - The source media URN
   * @param {string} toUrn - The target media URN
   * @returns {CapFabEdge[]}
   */
  getDirectEdges(fromUrn, toUrn) {
    const edges = this.getOutgoing(fromUrn).filter(edge => edge.toUrn === toUrn);
    edges.sort((a, b) => b.specificity - a.specificity);
    return edges;
  }

  /**
   * Check if a conversion path exists from one URN to another.
   * Uses BFS to find if there's any path (direct or through intermediates).
   * @param {string} fromUrn - The source media URN
   * @param {string} toUrn - The target media URN
   * @returns {boolean}
   */
  canConvert(fromUrn, toUrn) {
    if (fromUrn === toUrn) {
      return true;
    }

    if (!this.nodes.has(fromUrn) || !this.nodes.has(toUrn)) {
      return false;
    }

    const visited = new Set();
    const queue = [fromUrn];
    visited.add(fromUrn);

    while (queue.length > 0) {
      const current = queue.shift();

      for (const edge of this.getOutgoing(current)) {
        if (edge.toUrn === toUrn) {
          return true;
        }
        if (!visited.has(edge.toUrn)) {
          visited.add(edge.toUrn);
          queue.push(edge.toUrn);
        }
      }
    }

    return false;
  }

  /**
   * Find the shortest conversion path from one URN to another.
   * @param {string} fromUrn - The source media URN
   * @param {string} toUrn - The target media URN
   * @returns {CapFabEdge[]|null} Array of edges representing the path, or null if no path exists
   */
  findPath(fromUrn, toUrn) {
    if (fromUrn === toUrn) {
      return [];
    }

    if (!this.nodes.has(fromUrn) || !this.nodes.has(toUrn)) {
      return null;
    }

    // BFS to find shortest path
    // visited maps urn -> {prevUrn, edgeIdx} or null for start node
    const visited = new Map();
    const queue = [fromUrn];
    visited.set(fromUrn, null);

    while (queue.length > 0) {
      const current = queue.shift();

      const indices = this.outgoing.get(current) || [];
      for (const edgeIdx of indices) {
        const edge = this.edges[edgeIdx];

        if (edge.toUrn === toUrn) {
          // Found the target - reconstruct path
          const path = [this.edges[edgeIdx]];

          let backtrack = current;
          let backtrackInfo = visited.get(backtrack);
          while (backtrackInfo !== null && backtrackInfo !== undefined) {
            path.push(this.edges[backtrackInfo.edgeIdx]);
            backtrack = backtrackInfo.prevUrn;
            backtrackInfo = visited.get(backtrack);
          }

          path.reverse();
          return path;
        }

        if (!visited.has(edge.toUrn)) {
          visited.set(edge.toUrn, { prevUrn: current, edgeIdx });
          queue.push(edge.toUrn);
        }
      }
    }

    return null;
  }

  /**
   * Find all conversion paths from one URN to another (up to a maximum depth).
   * @param {string} fromUrn - The source media URN
   * @param {string} toUrn - The target media URN
   * @param {number} maxDepth - Maximum path length to search
   * @returns {CapFabEdge[][]} Array of paths (each path is an array of edges)
   */
  findAllPaths(fromUrn, toUrn, maxDepth) {
    if (!this.nodes.has(fromUrn) || !this.nodes.has(toUrn)) {
      return [];
    }

    const allPaths = [];
    const currentPath = [];
    const visited = new Set();

    this._dfsFindPaths(fromUrn, toUrn, maxDepth, currentPath, visited, allPaths);

    // Sort by path length (shortest first)
    allPaths.sort((a, b) => a.length - b.length);

    // Convert indices to edge references
    return allPaths.map(indices => indices.map(i => this.edges[i]));
  }

  /**
   * DFS helper for finding all paths
   * @private
   */
  _dfsFindPaths(current, target, remainingDepth, currentPath, visited, allPaths) {
    if (remainingDepth === 0) {
      return;
    }

    const indices = this.outgoing.get(current) || [];
    for (const edgeIdx of indices) {
      const edge = this.edges[edgeIdx];

      if (edge.toUrn === target) {
        // Found a path
        allPaths.push([...currentPath, edgeIdx]);
      } else if (!visited.has(edge.toUrn)) {
        // Continue searching
        visited.add(edge.toUrn);
        currentPath.push(edgeIdx);

        this._dfsFindPaths(edge.toUrn, target, remainingDepth - 1, currentPath, visited, allPaths);

        currentPath.pop();
        visited.delete(edge.toUrn);
      }
    }
  }

  /**
   * Find the best (highest specificity) conversion path from one URN to another.
   * @param {string} fromUrn - The source media URN
   * @param {string} toUrn - The target media URN
   * @param {number} maxDepth - Maximum path length to search
   * @returns {CapFabEdge[]|null} Array of edges representing the best path, or null if no path exists
   */
  findBestPath(fromUrn, toUrn, maxDepth) {
    const allPaths = this.findAllPaths(fromUrn, toUrn, maxDepth);

    if (allPaths.length === 0) {
      return null;
    }

    let bestPath = null;
    let bestScore = -1;

    for (const path of allPaths) {
      const score = path.reduce((sum, edge) => sum + edge.specificity, 0);
      if (score > bestScore) {
        bestScore = score;
        bestPath = path;
      }
    }

    return bestPath;
  }

  /**
   * Get all URNs that have at least one outgoing edge.
   * @returns {string[]}
   */
  getInputUrns() {
    return Array.from(this.outgoing.keys());
  }

  /**
   * Get all URNs that have at least one incoming edge.
   * @returns {string[]}
   */
  getOutputUrns() {
    return Array.from(this.incoming.keys());
  }

  /**
   * Get statistics about the graph.
   * @returns {CapFabStats}
   */
  stats() {
    return new CapFabStats(
      this.nodes.size,
      this.edges.length,
      this.outgoing.size,
      this.incoming.size
    );
  }
}

// ============================================================================
// StdinSource - Represents stdin input source (data or file reference)
// ============================================================================

/**
 * Stdin source kinds
 */
const StdinSourceKind = {
  DATA: 'data',
  FILE_REFERENCE: 'file_reference'
};

/**
 * Represents the source for stdin data.
 * For cartridges (via gRPC/XPC), using FileReference avoids size limits
 * by letting the receiving side read the file locally.
 */
class StdinSource {
  /**
   * Create a StdinSource (use static factory methods instead)
   * @param {string} kind - StdinSourceKind.DATA or StdinSourceKind.FILE_REFERENCE
   * @param {Object} options - Options for the source
   * @private
   */
  constructor(kind, options = {}) {
    this.kind = kind;

    if (kind === StdinSourceKind.DATA) {
      this.data = options.data || null;
    } else if (kind === StdinSourceKind.FILE_REFERENCE) {
      this.trackedFileId = options.trackedFileId || '';
      this.originalPath = options.originalPath || '';
      this.securityBookmark = options.securityBookmark || null;
      this.mediaUrn = options.mediaUrn || '';
    }
  }

  /**
   * Create a StdinSource from raw data bytes
   * @param {Uint8Array|Buffer|null} data - The raw bytes for stdin
   * @returns {StdinSource}
   */
  static fromData(data) {
    return new StdinSource(StdinSourceKind.DATA, { data });
  }

  /**
   * Create a StdinSource from a file reference
   * Used for cartridges to read files locally instead of sending bytes over the wire.
   * @param {string} trackedFileId - ID for lifecycle management
   * @param {string} originalPath - Original file path (for logging/debugging)
   * @param {Uint8Array|Buffer|null} securityBookmark - Security bookmark data
   * @param {string} mediaUrn - Media URN so receiver knows expected type
   * @returns {StdinSource}
   */
  static fromFileReference(trackedFileId, originalPath, securityBookmark, mediaUrn) {
    return new StdinSource(StdinSourceKind.FILE_REFERENCE, {
      trackedFileId,
      originalPath,
      securityBookmark,
      mediaUrn
    });
  }

  /**
   * Check if this is a data source
   * @returns {boolean}
   */
  isData() {
    return this.kind === StdinSourceKind.DATA;
  }

  /**
   * Check if this is a file reference source
   * @returns {boolean}
   */
  isFileReference() {
    return this.kind === StdinSourceKind.FILE_REFERENCE;
  }
}

// =============================================================================
// Cartridge Repository System
// =============================================================================

/**
 * Cartridge capability summary from registry
 */
class CartridgeCapSummary {
  constructor(urn, title, description = '') {
    this.urn = urn;
    this.title = title;
    this.description = description;
  }
}

/**
 * Cartridge cap group from registry
 */
class CartridgeCapGroup {
  constructor(data) {
    if (!data.name) throw new Error('CapGroup missing name');
    this.name = data.name;
    this.caps = (data.caps || []).map(c => new CartridgeCapSummary(c.urn, c.title, c.description || ''));
    this.adapter_urns = data.adapter_urns || [];
  }

  /** Flat caps in this group */
  allCaps() {
    return this.caps;
  }
}

// =============================================================================
// Registry charters
// =============================================================================
//
// What makes a URL a MachineFabric registry. Mirrors Rust
// `bifaci/charter.rs`.
//
// A registry — of cartridges, of fabric definitions, or of app releases — is
// named by its ANCHOR, which may be any URL. The one convention anywhere is
// that `<anchor>/charter.json` and `<anchor>/charter.json.sig` exist.
// Everything else is read from the charter, never derived from the shape of a
// URL: the registry's slug (its folder on disk), its kind, the environment its
// contents are signed under, the locations of its manifests, and for a
// cartridge registry the fabric its caps resolve against.
//
// This reads a charter and holds it to its shape, to the folder it is stored
// in and to the anchor its cartridges record. It does NOT verify the
// signature: this mirror carries no chain verification (`release_cert.rs` and
// `charter.rs` in the Rust library are the only implementation of it), and a
// mirror that stubbed one would be worse than a mirror that has none. The
// browser reads slugs only from charters it is given; it derives none.

/** The format discriminator inside every charter body. */
const CHARTER_FORMAT = 'machinefabric-registry-charter/1';
/** The charter's file name under its anchor and in a registry's folder. */
const CHARTER_FILE = 'charter.json';
/** The charter signature's file name. */
const CHARTER_SIG_FILE = 'charter.json.sig';
/**
 * The reserved folder name of cartridges built with no registry. No charter
 * may claim it.
 */
const DEV_SLUG = 'dev';

/** The three kinds of registry. */
const RegistryKind = Object.freeze({
  CARTRIDGES: 'cartridges',
  FABRIC: 'fabric',
  RELEASES: 'releases',
});

/**
 * Per kind, the locations a charter must declare, each with the placeholders
 * its template must use — all of them and no others.
 */
const REGISTRY_LOCATIONS = Object.freeze({
  [RegistryKind.CARTRIDGES]: { manifest: ['registry_version'] },
  [RegistryKind.FABRIC]: { manifest: ['manifest_version'], latest: [], definition: ['kind', 'urn_hash', 'version'] },
  [RegistryKind.RELEASES]: { manifest: ['app_id'] },
});

const CHARTER_FIELDS = ['format', 'anchor', 'kind', 'slug', 'environment', 'experiment', 'locations', 'fabric', 'issued_at', 'not_after'];
const CHARTER_REQUIRED_FIELDS = ['format', 'anchor', 'kind', 'slug', 'environment', 'locations', 'issued_at', 'not_after'];

/** Why a charter could not be had or used. */
const CharterErrorKind = Object.freeze({
  /** The bytes are not a charter document, or it breaks its shape. */
  MALFORMED: 'malformed',
  /** A charter that reads, and is not the one asked for. */
  REFUSED: 'refused',
  /** A stored charter could not be read from disk. */
  UNREADABLE: 'unreadable',
  /** Nothing is at `<anchor>/charter.json`: the URL is not a MachineFabric registry. */
  UNCHARTERED: 'unchartered',
  /** The anchor answered with an HTTP error other than 404. */
  HTTP: 'http',
  /** The anchor could not be reached. */
  UNREACHABLE: 'unreachable',
});

class CharterError extends Error {
  constructor(kind, message) {
    super(message);
    this.name = 'CharterError';
    this.kind = kind;
  }
}

const malformedCharter = (message) => new CharterError(CharterErrorKind.MALFORMED, message);

/** Whether `s` can be a registry slug: `[a-z0-9][a-z0-9.-]{0,62}`, and not the reserved "dev". */
function isRegistrySlug(s) {
  return typeof s === 'string' && s !== DEV_SLUG && /^[a-z0-9][a-z0-9.-]{0,62}$/.test(s);
}

/** Whether `s` can be a lab experiment id: `[a-z0-9][a-z0-9-]{0,39}`. */
function isExperimentId(s) {
  return typeof s === 'string' && /^[a-z0-9][a-z0-9-]{0,39}$/.test(s);
}

function checkHttps(what, url) {
  const i = url.indexOf('://');
  const rest = i >= 0 ? url.slice(i + 3) : '';
  if (i < 0 || url.slice(0, i) !== 'https' || rest.length === 0 || rest.startsWith('/')) {
    throw malformedCharter(`${what} '${url}' is not an https URL`);
  }
  if (/[?#]/.test(url)) {
    throw malformedCharter(`${what} '${url}' carries a query or fragment`);
  }
}

/**
 * The {name} placeholders a template uses, in order of first use. A stray
 * brace is an error rather than literal text.
 */
function placeholdersIn(template) {
  const out = [];
  let rest = template;
  for (;;) {
    const at = rest.search(/[{}]/);
    if (at < 0) return out;
    if (rest[at] === '}') throw malformedCharter(`'${template}' has an unmatched '}'`);
    const after = rest.slice(at + 1);
    const end = after.indexOf('}');
    if (end < 0) throw malformedCharter(`'${template}' has an unclosed '{'`);
    const name = after.slice(0, end);
    if (!/^[a-z_]+$/.test(name)) {
      throw malformedCharter(`'${template}' has a placeholder '{${name}}' that is not a name`);
    }
    if (!out.includes(name)) out.push(name);
    rest = after.slice(end + 1);
  }
}

const isTime = (value) => Number.isInteger(value) && value >= 0;

/** A charter body, as signed. */
class Charter {
  /**
   * A charter's fields, each of the type a charter has; no field a charter
   * does not have. The shape rules are `validate`'s.
   * @param {Object} obj
   * @returns {Charter}
   */
  static fromObject(obj) {
    const notACharter = (why) => malformedCharter(`the charter is not a charter document: ${why}`);
    if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) throw notACharter('not a JSON object');
    for (const key of Object.keys(obj).sort()) {
      if (!CHARTER_FIELDS.includes(key)) throw notACharter(`unknown field '${key}'`);
    }
    for (const key of CHARTER_REQUIRED_FIELDS) {
      if (!Object.prototype.hasOwnProperty.call(obj, key)) throw notACharter(`no '${key}'`);
    }
    for (const key of ['format', 'anchor', 'kind', 'slug', 'environment']) {
      if (typeof obj[key] !== 'string') throw notACharter(`'${key}' is not a string`);
    }
    for (const key of ['experiment', 'fabric']) {
      if (obj[key] !== undefined && obj[key] !== null && typeof obj[key] !== 'string') {
        throw notACharter(`'${key}' is not a string`);
      }
    }
    if (!Object.values(RegistryKind).includes(obj.kind)) throw notACharter(`kind '${obj.kind}' is not a kind of registry`);
    const locations = obj.locations;
    if (locations === null || typeof locations !== 'object' || Array.isArray(locations)
        || !Object.values(locations).every(v => typeof v === 'string')) {
      throw notACharter('locations are not templates by name');
    }
    if (!isTime(obj.issued_at)) throw notACharter(`'issued_at' is not a time`);
    if (obj.not_after !== null && !isTime(obj.not_after)) throw notACharter(`'not_after' is not a time`);
    const charter = new Charter();
    charter.format = obj.format;
    charter.anchor = obj.anchor;
    charter.kind = obj.kind;
    charter.slug = obj.slug;
    charter.environment = obj.environment;
    charter.experiment = obj.experiment === undefined ? null : obj.experiment;
    charter.locations = { ...locations };
    charter.fabric = obj.fabric === undefined ? null : obj.fabric;
    charter.issuedAt = obj.issued_at;
    charter.notAfter = obj.not_after;
    return charter;
  }

  /**
   * A charter's JSON, read: the format first, then the fields, then the shape.
   * @param {Object} obj - The parsed JSON body
   * @returns {Charter}
   */
  static parse(obj) {
    if (obj === null || typeof obj !== 'object' || obj.format === undefined) {
      throw malformedCharter('the charter is not a charter document: no format');
    }
    if (obj.format !== CHARTER_FORMAT) {
      throw malformedCharter(`the charter declares format '${obj.format}' (this build reads '${CHARTER_FORMAT}')`);
    }
    const charter = Charter.fromObject(obj);
    try {
      charter.validate();
    } catch (e) {
      throw malformedCharter(`the charter is not a charter document: ${e.message}`);
    }
    return charter;
  }

  /** The charter as its JSON object. */
  toObject() {
    const out = {
      format: this.format, anchor: this.anchor, kind: this.kind, slug: this.slug, environment: this.environment,
    };
    if (this.experiment !== null) out.experiment = this.experiment;
    out.locations = { ...this.locations };
    if (this.fabric !== null) out.fabric = this.fabric;
    out.issued_at = this.issuedAt;
    out.not_after = this.notAfter;
    return out;
  }

  /** Hold the charter to the shape every charter must have, whoever signed it. */
  validate() {
    if (this.format !== CHARTER_FORMAT) throw malformedCharter(`format '${this.format}' is not '${CHARTER_FORMAT}'`);
    checkHttps('anchor', this.anchor);
    if (this.anchor.endsWith('/')) throw malformedCharter(`anchor '${this.anchor}' ends with '/'`);
    if (!isRegistrySlug(this.slug)) {
      throw malformedCharter(`slug '${this.slug}' is not a registry slug ([a-z0-9][a-z0-9.-]{0,62}, not '${DEV_SLUG}')`);
    }
    if (!/^[a-z0-9-]+$/.test(this.environment)) {
      throw malformedCharter(`environment '${this.environment}' is not a label ([a-z0-9-]+)`);
    }
    if (this.experiment !== null && !isExperimentId(this.experiment)) {
      throw malformedCharter(`experiment '${this.experiment}' is not an experiment id ([a-z0-9][a-z0-9-]{0,39})`);
    }
    const required = REGISTRY_LOCATIONS[this.kind];
    for (const name of Object.keys(this.locations)) {
      if (!(name in required)) throw malformedCharter(`location '${name}' is not one a ${this.kind} registry has`);
    }
    for (const name of Object.keys(required).sort()) {
      const template = this.locations[name];
      if (template === undefined) throw malformedCharter(`a ${this.kind} registry must declare location '${name}'`);
      checkHttps(`location '${name}'`, template);
      const used = placeholdersIn(template);
      for (const placeholder of used) {
        if (!required[name].includes(placeholder)) {
          throw malformedCharter(`location '${name}' uses '{${placeholder}}', which it does not take`);
        }
      }
      for (const placeholder of required[name]) {
        if (!used.includes(placeholder)) throw malformedCharter(`location '${name}' must use '{${placeholder}}'`);
      }
    }
    if (this.kind === RegistryKind.CARTRIDGES) {
      if (this.fabric === null) throw malformedCharter('a cartridges registry must name its fabric');
      checkHttps('fabric', this.fabric);
      if (this.fabric.endsWith('/')) throw malformedCharter(`fabric '${this.fabric}' ends with '/'`);
    } else if (this.fabric !== null) {
      throw malformedCharter(`only a cartridges registry names a fabric, and this is a ${this.kind} registry`);
    }
    if (this.notAfter !== null && this.notAfter <= this.issuedAt) {
      throw malformedCharter(`not_after ${this.notAfter} is not after issued_at ${this.issuedAt}`);
    }
  }

  /**
   * One location with its placeholders filled. Every placeholder the template
   * uses must be given, and nothing else may be.
   * @param {string} name
   * @param {Object<string, string|number>} values
   * @returns {string}
   */
  location(name, values) {
    const template = this.locations[name];
    if (template === undefined) {
      throw malformedCharter(`the ${this.kind} registry at ${this.anchor} has no location '${name}'`);
    }
    const used = placeholdersIn(template);
    for (const key of Object.keys(values)) {
      if (!used.includes(key)) throw malformedCharter(`location '${name}' does not take '${key}'`);
    }
    let out = template;
    for (const placeholder of used) {
      if (!(placeholder in values)) throw malformedCharter(`location '${name}' needs '${placeholder}'`);
      out = out.split(`{${placeholder}}`).join(String(values[placeholder]));
    }
    return out;
  }
}

/**
 * The charter at `<anchor>/charter.json`, read and held to the anchor and kind
 * asked. The signature beside it is the Rust host's to verify (see above); a
 * client of this mirror reads the charter's locations and nothing more.
 *
 * @param {string} anchor
 * @param {string} kind - A RegistryKind
 * @param {function(string): Promise<{status: number, ok: boolean, json: function(): Promise<*>}>} fetchIt
 * @returns {Promise<Charter>}
 */
async function fetchCharter(anchor, kind, fetchIt) {
  const url = `${anchor}/${CHARTER_FILE}`;
  let response;
  try {
    response = await fetchIt(`${url}?cb=${Date.now()}`);
  } catch (e) {
    throw new CharterError(CharterErrorKind.UNREACHABLE, `cannot reach ${url}: ${e.message}`);
  }
  if (response.status === 404) {
    throw new CharterError(CharterErrorKind.UNCHARTERED, `${anchor} has no charter (${url} answered 404) — it is not a MachineFabric registry`);
  }
  if (!response.ok) {
    throw new CharterError(CharterErrorKind.HTTP, `${url} answered HTTP ${response.status}`);
  }
  const refused = (why) => new CharterError(CharterErrorKind.REFUSED, `the charter of ${anchor} was refused: ${why}`);
  let charter;
  try {
    charter = Charter.parse(await response.json());
  } catch (e) {
    throw refused(e.message);
  }
  if (charter.anchor !== anchor) throw refused(`it is the charter of ${charter.anchor}`);
  if (charter.kind !== kind) throw refused(`it charters a ${charter.kind} registry, not a ${kind} one`);
  return charter;
}

/**
 * The charter stored in a registry's folder, held to its shape and its kind,
 * and the folder to its slug. Node only.
 * @param {string} folder
 * @param {string} kind - A RegistryKind
 * @returns {Charter}
 */
function readStoredCharter(folder, kind) {
  const { fs, path } = nodeModules('reading a stored charter');
  const file = path.join(folder, CHARTER_FILE);
  let body;
  try {
    body = fs.readFileSync(file, 'utf8');
  } catch (e) {
    throw new CharterError(CharterErrorKind.UNREADABLE, `cannot read ${file}: ${e.message}`);
  }
  if (!fs.existsSync(path.join(folder, CHARTER_SIG_FILE))) {
    throw new CharterError(CharterErrorKind.UNREADABLE, `the charter in ${folder} has no signature beside it`);
  }
  let json;
  try {
    json = JSON.parse(body);
  } catch (e) {
    throw malformedCharter(`the charter is not a charter document: ${e.message}`);
  }
  const charter = Charter.parse(json);
  if (charter.kind !== kind) {
    throw new CharterError(CharterErrorKind.REFUSED, `the charter is for a ${charter.kind} registry, not a ${kind} one`);
  }
  if (path.basename(folder) !== charter.slug) {
    throw new CharterError(CharterErrorKind.REFUSED,
      `the charter for '${charter.anchor}' names slug '${charter.slug}', but it is stored in a folder named '${path.basename(folder)}'`);
  }
  return charter;
}

/**
 * Among the registry folders under `root`, the one whose stored charter is of
 * `kind` and for `anchor`: `{folder, charter}`, or null. A folder whose
 * charter does not read is passed over. Node only.
 */
function storedCharterFor(root, anchor, kind) {
  const { fs, path } = nodeModules('finding a stored charter');
  let names;
  try {
    names = fs.readdirSync(root).sort();
  } catch (_e) {
    return null;
  }
  for (const name of names) {
    const folder = path.join(root, name);
    if (!fs.existsSync(path.join(folder, CHARTER_FILE))) continue;
    let charter;
    try {
      charter = readStoredCharter(folder, kind);
    } catch (e) {
      console.warn(`[capdag] the charter stored in ${folder} is not used: ${e.message}`);
      continue;
    }
    if (charter.anchor === anchor) return { folder, charter };
  }
  return null;
}

/**
 * What one top-level folder of a cartridge tree holds: the cartridges built
 * with no registry, or a chartered registry's — named by the charter stored
 * in it, never by its own name.
 */
class RegistryFolder {
  /** @param {Charter|null} charter - null for the reserved dev folder */
  constructor(charter) {
    this.charter = charter;
  }

  /** Open a top-level folder: "dev" by its reserved name, any other by the cartridges charter stored in it. Node only. */
  static open(folder) {
    const { path } = nodeModules('opening a registry folder');
    if (path.basename(folder) === DEV_SLUG) return new RegistryFolder(null);
    return new RegistryFolder(readStoredCharter(folder, RegistryKind.CARTRIDGES));
  }

  /** The folder's name. */
  get slug() {
    return this.charter === null ? DEV_SLUG : this.charter.slug;
  }

  /** The anchor every cartridge in the folder must record: null for dev. */
  get anchor() {
    return this.charter === null ? null : this.charter.anchor;
  }
}

// =============================================================================
// Host-compatibility resolution for registry cartridges
// =============================================================================
//
// Mirrors capdag::bifaci::cartridge_repo: host_platform(), CompatStatus,
// CartridgeBuild::primary_package and CartridgeInfo::resolve_for_host.

/**
 * The platform string ({os}-{arch}) of the runtime that calls this, in the
 * exact form the registry uses (`darwin-arm64`, `darwin-x86_64`,
 * `linux-x86_64`, `windows-x86_64`). Single source of truth: every consumer
 * that needs "what am I running on?" calls this rather than re-deriving the
 * os/arch mapping.
 *
 * Mirrors capdag::bifaci::cartridge_repo::host_platform. The Rust version
 * derives os/arch from `cfg!`/`std::env::consts` at compile time; the Node
 * equivalent reads `process.platform`/`process.arch` at runtime — the engine
 * binary literally runs on this platform, so this is the authoritative host
 * string for compatibility resolution. Node's `darwin`/`linux`/`win32` map to
 * the registry's `darwin`/`linux`/`windows`; Node's `arm64`/`x64` map to the
 * registry's `arm64`/`x86_64`. Any platform/arch Node reports that has no
 * mapping passes through unchanged, exactly as the Rust fallback does.
 *
 * @returns {string} The normalized `{os}-{arch}` host platform string.
 */
function hostPlatform() {
  const rawOs = process.platform;
  let os;
  if (rawOs === 'darwin') {
    os = 'darwin';
  } else if (rawOs === 'linux') {
    os = 'linux';
  } else if (rawOs === 'win32') {
    os = 'windows';
  } else {
    os = rawOs;
  }
  const rawArch = process.arch;
  let arch;
  if (rawArch === 'arm64') {
    arch = 'arm64';
  } else if (rawArch === 'x64') {
    arch = 'x86_64';
  } else {
    arch = rawArch;
  }
  return `${os}-${arch}`;
}

/**
 * Host-compatibility status of a registry cartridge, resolved against a
 * host's platform and the fabric manifest version it is built against.
 * Mirrors Rust CompatStatus.
 */
const CompatStatus = Object.freeze({
  // The latest version has an installable build for this host's platform and
  // fabric manifest — install it.
  COMPATIBLE: 'compatible',
  // The latest version has no such build, but an older version does;
  // resolvedVersion names that older version. Install it, mark outdated.
  COMPATIBLE_OUTDATED: 'compatible_outdated',
  // No version has such a build. Nothing to install; the reason says whether
  // the platform has no build at all or only builds for other fabric
  // manifests, naming them.
  INCOMPATIBLE: 'incompatible',
});

/**
 * The installer package the host should use for a build, preferring the
 * platform's native format, from `packages[]` alone. Returns `null` when the
 * build declares no packages or an empty list, which a validated manifest
 * never holds. The singular `package` a registry writes beside it for
 * installed macOS apps is read by no one.
 *
 * Mirrors CartridgeBuild::primary_package. Builds in the JS model are plain
 * objects (`{platform, fabricManifestVersion, packages}`), so this is a free function
 * taking the build object rather than a method.
 *
 * @param {Object} build - A platform build object with `platform` and its
 *   `packages` array.
 * @returns {Object|null} The chosen distribution-info object, or null.
 */
function primaryPackage(build) {
  const os = String(build.platform || '').split('-')[0];
  let preference;
  switch (os) {
    case 'darwin': preference = ['pkg']; break;
    case 'linux': preference = ['deb', 'rpm']; break;
    case 'windows': preference = ['msi', 'exe']; break;
    default: preference = []; break;
  }
  if (!Array.isArray(build.packages) || build.packages.length === 0) return null;
  for (const format of preference) {
    const pkg = build.packages.find(p => p.format === format);
    if (pkg) return pkg;
  }
  return build.packages[0];
}

/**
 * The resolved verdict a host attaches to an available cartridge: which
 * version and build it installs (if any) and a human reason when it is not
 * the latest. Mirrors CartridgeCompatibilityResolution.
 */
class CartridgeCompatibilityResolution {
  /**
   * @param {Object} opts
   * @param {string} opts.status - A CompatStatus value.
   * @param {string} opts.hostPlatform - The host platform this was resolved for.
   * @param {number} opts.hostFabricManifestVersion - The fabric manifest
   *   version the host is built against, which the resolved build records.
   * @param {string|null} [opts.resolvedVersion] - Newest version with an
   *   installable build for this host (null when Incompatible).
   * @param {Object|null} [opts.resolvedBuild] - That version's build for this
   *   host (null when Incompatible); its primaryPackage is what the host
   *   installs.
   * @param {string|null} [opts.reason] - Explanation when status is not Compatible.
   */
  constructor({ status, hostPlatform, hostFabricManifestVersion, resolvedVersion = null, resolvedBuild = null, reason = null }) {
    this.status = status;
    this.hostPlatform = hostPlatform;
    this.hostFabricManifestVersion = hostFabricManifestVersion;
    this.resolvedVersion = resolvedVersion;
    this.resolvedBuild = resolvedBuild;
    this.reason = reason;
  }
}

/**
 * Cartridge information from registry
 */
class CartridgeInfo {
  constructor(data) {
    this.id = data.id;
    this.name = data.name;
    this.version = data.version || '';
    this.description = data.description || '';
    this.author = data.author || '';
    this.pageUrl = data.pageUrl || '';
    this.teamId = data.teamId || '';
    this.signedAt = data.signedAt || '';
    this.minAppVersion = data.minAppVersion || '';
    if (!Array.isArray(data.cap_groups)) throw new Error(`CartridgeInfo ${data.id || '?'}: missing cap_groups array`);
    this.cap_groups = data.cap_groups.map(g => new CartridgeCapGroup(g));
    this.categories = data.categories || [];
    this.tags = data.tags || [];
    // Versions with platform-specific builds
    this.versions = data.versions || {};
    this.availableVersions = data.availableVersions || [];
    // Channel: 'release' or 'nightly'. Required — set by the registry
    // transformer when flattening the channel-partitioned registry.
    if (data.channel !== 'release' && data.channel !== 'nightly') {
      throw new Error(`CartridgeInfo ${data.id || '?'}: invalid or missing channel '${data.channel}'`);
    }
    this.channel = data.channel;
    // Registry URL: verbatim string the registry was fetched from.
    // Required and non-empty — every CartridgeInfo carries the URL of
    // the registry that served it so downstream consumers can build
    // the (registryUrl, channel, id) identity tuple without
    // re-deriving it. The registry transformer stamps this onto every
    // entry at flatten time.
    if (typeof data.registryUrl !== 'string' || data.registryUrl.length === 0) {
      throw new Error(`CartridgeInfo ${data.id || '?'}: registryUrl is required and must be a non-empty string`);
    }
    this.registryUrl = data.registryUrl;
  }

  /** All caps flattened across all cap_groups, deduplicated by URN */
  allCaps() {
    const seen = new Set();
    const result = [];
    for (const group of this.cap_groups) {
      for (const cap of group.caps) {
        if (!seen.has(cap.urn)) {
          seen.add(cap.urn);
          result.push(cap);
        }
      }
    }
    return result;
  }

  /**
   * Check if cartridge is signed (has team_id and signed_at)
   */
  isSigned() {
    return this.teamId.length > 0 && this.signedAt.length > 0;
  }

  /**
   * Get all platforms available across all versions
   */
  availablePlatforms() {
    const platforms = new Set();
    for (const versionData of Object.values(this.versions)) {
      for (const build of (versionData.builds || [])) {
        platforms.add(build.platform);
      }
    }
    return Array.from(platforms).sort();
  }

  /**
   * The build of `version` a host on `hostPlatform` at fabric manifest
   * `hostFabricManifestVersion` installs, if that version holds one: for the
   * platform, recorded at the host's manifest, with an installer package.
   *
   * @param {string} version
   * @param {string} hostPlatform
   * @param {number} hostFabricManifestVersion
   * @returns {Object|null}
   */
  buildForHost(version, hostPlatform, hostFabricManifestVersion) {
    const versionData = this.versions[version];
    if (!versionData) return null;
    return (versionData.builds || []).find(b =>
      b.platform === hostPlatform
      && b.fabricManifestVersion === hostFabricManifestVersion
      && primaryPackage(b) !== null) || null;
  }

  /**
   * Resolve which version and build a host installs: of the versions, newest
   * first (`availableVersions` is the authoritative newest-first ordering),
   * the newest holding a build for `hostPlatform`, recorded at the host's own
   * fabric manifest version, that carries an installer package. A host admits
   * a cartridge only at its own fabric manifest version, so it never installs
   * a build for another one. The decision is the proved model's
   * (CapDAG.Registry.Install.resolve):
   *   - the version found IS the latest (`this.version`) → Compatible
   *   - it is older than the latest → CompatibleOutdated
   *   - none holds one → Incompatible, saying whether the platform has no
   *     installable build at all or only builds for other manifests, and
   *     naming those
   *
   * A build that records no fabric manifest is read as built for 0, a
   * version no host is built against: validation refuses such a build in a
   * manifest, so it reaches no host.
   *
   * Mirrors CartridgeInfo::resolve_for_host.
   *
   * @param {string} hostPlatform - Normally `hostPlatform()`.
   * @param {number} hostFabricManifestVersion - The fabric manifest version
   *   the host is built against.
   * @returns {CartridgeCompatibilityResolution}
   */
  resolveForHost(hostPlatform, hostFabricManifestVersion) {
    if (!Number.isInteger(hostFabricManifestVersion) || hostFabricManifestVersion < 0) {
      throw new Error(`resolveForHost: hostFabricManifestVersion must be a non-negative integer, got ${hostFabricManifestVersion}`);
    }
    const latest = this.version;
    const listed = this.availableVersions
      .filter(ver => this.versions[ver])
      .map(ver => ({
        version: ver,
        builds: (this.versions[ver].builds || []).map(b => ({
          platform: String(b.platform || ''),
          manifest: BigInt(Number.isInteger(b.fabricManifestVersion) ? b.fabricManifestVersion : 0),
          installable: primaryPackage(b) !== null,
        })),
      }));
    const choice = model.resolve(latest, listed, hostPlatform, BigInt(hostFabricManifestVersion));
    const resolved = (status, version, reason) => {
      const build = this.buildForHost(version, hostPlatform, hostFabricManifestVersion);
      if (!build) {
        throw new Error(`BUG: the install model chose ${this.id} v${version}, which holds no installable ${hostPlatform} build for fabric manifest ${hostFabricManifestVersion}`);
      }
      return new CartridgeCompatibilityResolution({
        status, hostPlatform, hostFabricManifestVersion, resolvedVersion: version, resolvedBuild: build, reason,
      });
    };
    const nothing = (reason) => new CartridgeCompatibilityResolution({
      status: CompatStatus.INCOMPATIBLE, hostPlatform, hostFabricManifestVersion,
      resolvedVersion: null, resolvedBuild: null, reason,
    });
    switch (choice.kind) {
      case 'current':
        return resolved(CompatStatus.COMPATIBLE, choice.version, null);
      case 'outdated':
        return resolved(CompatStatus.COMPATIBLE_OUTDATED, choice.version,
          `Latest ${latest} has no ${hostPlatform} build for fabric manifest ${hostFabricManifestVersion}; newest for it is ${choice.version}`);
      case 'noPlatform':
        return nothing(`No installable ${hostPlatform} build of ${this.id} in any version`);
      case 'otherManifests':
        return nothing(`No installable ${hostPlatform} build of ${this.id} for fabric manifest ${hostFabricManifestVersion}; its builds are for manifest ${choice.manifests.join(', ')}`);
      default:
        throw new Error(`BUG: the model's Choice has four constructors, not ${choice.kind}`);
    }
  }
}

/**
 * Cartridge suggestion for a missing cap.
 *
 * `(registryUrl, channel, cartridgeId)` is the suggesting
 * cartridge's full identity — installs of the same id from
 * different registries × channels are independent records and the
 * client keeps both visible. `registryUrl` is required and
 * non-empty; suggestions never come from dev installs.
 */
class CartridgeSuggestion {
  constructor(data) {
    this.cartridgeId = data.cartridgeId;
    this.cartridgeName = data.cartridgeName;
    this.cartridgeDescription = data.cartridgeDescription;
    this.capUrn = data.capUrn;
    this.capTitle = data.capTitle;
    this.latestVersion = data.latestVersion;
    this.repoUrl = data.repoUrl;
    this.pageUrl = data.pageUrl;
    if (data.channel !== 'release' && data.channel !== 'nightly') {
      throw new Error(`CartridgeSuggestion: invalid or missing channel '${data.channel}'`);
    }
    this.channel = data.channel;
    if (typeof data.registryUrl !== 'string' || data.registryUrl.length === 0) {
      throw new Error("CartridgeSuggestion: registryUrl is required and must be a non-empty string");
    }
    this.registryUrl = data.registryUrl;
  }
}

/**
 * Cartridge registry cache entry. The cartridges map is keyed by
 * `<registryUrl>:<channel>:<id>` so the same id can independently
 * coexist across multiple registries × both channels.
 */
/**
 * The schema revision of the cartridge registry this build reads
 * (`schemas/cartridge-registry/v10.json`): its cap groups carry each
 * cartridge's cap definitions exactly as its manifest declares them,
 * including the dims each was built from.
 */
const CARTRIDGE_REGISTRY_SCHEMA_VERSION = '10.0';

/**
 * The cartridge registry regime version this build speaks
 * (`schemas/cartridge-registry/registry-version.txt`): the
 * `{registry_version}` a registry charter's manifest location is filled
 * with. A registry of any other version is refused, never reinterpreted.
 */
const CARTRIDGE_REGISTRY_VERSION = 6;

class CartridgeRepoCache {
  constructor(repoUrl) {
    this.cartridges = new Map(); // "<registryUrl>:<channel>:<id>" -> CartridgeInfo
    this.capToCartridges = new Map(); // cap_urn -> [{registryUrl, channel, id}]
    this.lastUpdated = Date.now();
    this.repoUrl = repoUrl;
  }
}

function _cacheKey(registryUrl, channel, id) {
  return `${registryUrl}:${channel}:${id}`;
}

/**
 * Cartridge repository client - fetches and caches cartridge registry
 */
class CartridgeRepoClient {
  /**
   * @param {number} [cacheTtlSeconds]
   * @param {Object} [options]
   * @param {function(string): Promise<Response>} [options.fetch] - How a URL
   *   is fetched (the runtime's `fetch` when not given)
   */
  constructor(cacheTtlSeconds = 3600, options = {}) {
    this.caches = new Map(); // repo_url -> CartridgeRepoCache
    this.cacheTtl = cacheTtlSeconds * 1000; // Convert to milliseconds
    this._fetch = options.fetch || ((url) => globalThis.fetch(url));
    // The charter of every registry synced, by anchor.
    this._charters = new Map();
  }

  /** The charter of a registry this client has synced, by anchor, or null. */
  charter(anchor) {
    return this._charters.get(anchor) || null;
  }

  /**
   * Fetch a registry's charter from its anchor, then the channel-partitioned
   * manifest (schema CARTRIDGE_REGISTRY_SCHEMA_VERSION) from where the
   * charter says it is, and flatten it to a list of `CartridgeInfo`, one per
   * `(channel, id)` pair.
   *
   * The charter comes first and decides everything after it: a URL with no
   * charter, or one whose charter is not this registry's, is never asked for
   * a manifest. The manifest must name the anchor as its registry and the
   * fabric the charter names as its fabric.
   *
   * A manifest that cannot be read — any non-success status, 404 included,
   * or a body that is not JSON — throws, naming the registry, the manifest's
   * URL and the cause. A registry with no cartridges is a manifest that lists
   * none, never a manifest that is not there: read as empty, a missing
   * manifest would say no cartridge provides caps the registry does provide
   * once it is published.
   */
  async fetchRegistry(repoUrl) {
    const charter = await fetchCharter(repoUrl, RegistryKind.CARTRIDGES, this._fetch);
    const manifestUrl = charter.location('manifest', { registry_version: CARTRIDGE_REGISTRY_VERSION });
    // A SLUG IS ONE REGISTRY'S: charters are unique by slug where they are
    // issued, so a second anchor whose charter names a slug another
    // registry's charter already holds is an invalid state, and is refused
    // rather than given that registry's folder.
    for (const [heldAnchor, held] of this._charters) {
      if (heldAnchor !== repoUrl && held.slug === charter.slug) {
        throw new CharterError(CharterErrorKind.REFUSED,
          `the charter of ${repoUrl} names the slug '${charter.slug}', which the charter of ${heldAnchor} already holds`);
      }
    }
    this._charters.set(repoUrl, charter);
    // The manifest is mutable; a CDN may hold an older publish. A fresh
    // cache-bust token forces one origin read per sync.
    const response = await this._fetch(`${manifestUrl}?cb=${Date.now()}`);
    if (!response.ok) {
      throw new Error(`Cartridge registry ${repoUrl}: its manifest at ${manifestUrl} answered HTTP ${response.status}`);
    }

    let data;
    try {
      data = await response.json();
    } catch (e) {
      throw new Error(`Cartridge registry ${repoUrl}: its manifest at ${manifestUrl} did not parse: ${e.message}`);
    }
    if (data.schemaVersion !== CARTRIDGE_REGISTRY_SCHEMA_VERSION) {
      throw new Error(`Cartridge registry from ${repoUrl} has schemaVersion '${data.schemaVersion}'; required: ${CARTRIDGE_REGISTRY_SCHEMA_VERSION}`);
    }
    // Cartridge registry regime version (CARTRIDGE_REGISTRY_VERSION). A
    // manifest from a different regime version is rejected, not reinterpreted.
    if (data.registryVersion !== CARTRIDGE_REGISTRY_VERSION) {
      throw new Error(`Cartridge registry from ${repoUrl} has registryVersion '${data.registryVersion}'; this build speaks v${CARTRIDGE_REGISTRY_VERSION}`);
    }
    // The manifest names its registry by anchor, and its fabric as the
    // charter does — byte-for-byte. A mismatch is a manifest published for
    // another registry, or served under the wrong one; identity downstream
    // depends on these strings, so nothing of it is ingested.
    if (typeof data.registryUrl !== 'string' || data.registryUrl.length === 0) {
      throw new Error(`Cartridge registry from ${repoUrl}: missing required top-level 'registryUrl' field`);
    }
    if (data.registryUrl !== repoUrl) {
      throw new Error(
        `Cartridge registry from ${repoUrl}: declared registryUrl '${data.registryUrl}' ` +
        `is not the registry's anchor. These must match byte-for-byte.`
      );
    }
    if (data.fabricRegistryUrl !== charter.fabric) {
      throw new Error(
        `Cartridge registry from ${repoUrl}: declared fabricRegistryUrl '${data.fabricRegistryUrl}', ` +
        `and its charter names the fabric '${charter.fabric}'`
      );
    }
    if (!data.channels || typeof data.channels !== 'object') {
      throw new Error(`Cartridge registry from ${repoUrl}: missing channels object`);
    }

    const out = [];
    for (const channel of ['release', 'nightly']) {
      const entry = data.channels[channel];
      if (!entry || typeof entry !== 'object' || !entry.cartridges || typeof entry.cartridges !== 'object') {
        throw new Error(`Cartridge registry from ${repoUrl}: channels.${channel}.cartridges must be an object`);
      }
      for (const [id, c] of Object.entries(entry.cartridges)) {
        out.push(new CartridgeInfo({
          ...c,
          id,
          version: c.latestVersion,
          channel,
          // Stamp registryUrl onto every entry — verbatim from the
          // registry self-reference (which we just verified equals
          // the fetched URL). Identity comparison downstream is
          // byte equality.
          registryUrl: data.registryUrl
        }));
      }
    }
    return out;
  }

  /**
   * Update cache from registry data.
   *
   * The cartridges map is keyed by `<channel>:<id>` so the same id can
   * coexist in release and nightly with separate metadata/versions. The
   * cap-to-cartridges index keys on the *normalized* tagged-URN form
   * (parse via CapUrn.fromString, then take toString()) and stores
   * `{channel, id}` references so suggestions preserve channel
   * provenance. A cap URN that fails to parse is a registry corruption:
   * we throw rather than silently keep the malformed string in the
   * index.
   */
  updateCache(repoUrl, cartridges) {
    const cache = new CartridgeRepoCache(repoUrl);

    for (const cartridge of cartridges) {
      cache.cartridges.set(
        _cacheKey(cartridge.registryUrl, cartridge.channel, cartridge.id),
        cartridge
      );

      for (const cap of cartridge.allCaps()) {
        const normalized = CapUrn.fromString(cap.urn).toString();
        if (!cache.capToCartridges.has(normalized)) {
          cache.capToCartridges.set(normalized, []);
        }
        cache.capToCartridges.get(normalized).push({
          registryUrl: cartridge.registryUrl,
          channel: cartridge.channel,
          id: cartridge.id
        });
      }
    }

    this.caches.set(repoUrl, cache);
  }

  /**
   * Check if cache is stale
   */
  isCacheStale(cache) {
    return (Date.now() - cache.lastUpdated) > this.cacheTtl;
  }

  /**
   * Sync cartridge data from repository URLs.
   *
   * Every registry is synced, a bad one not stalling the others; then, when
   * any could not be read or indexed, this throws one error naming each such
   * registry and its cause. A registry that could not be read holds no
   * cartridges in the cache, and the caller fails rather than treat it as a
   * registry with none.
   */
  async syncRepos(repoUrls) {
    const failures = [];
    for (const repoUrl of repoUrls) {
      try {
        const cartridges = await this.fetchRegistry(repoUrl);
        this.updateCache(repoUrl, cartridges);
      } catch (e) {
        failures.push(`cartridge registry ${repoUrl} could not be read: ${e.message}`);
      }
    }
    if (failures.length > 0) {
      throw new Error(failures.join('\n'));
    }
  }

  /**
   * Check if any repo needs syncing
   */
  needsSync(repoUrls) {
    for (const repoUrl of repoUrls) {
      const cache = this.caches.get(repoUrl);
      if (!cache || this.isCacheStale(cache)) {
        return true;
      }
    }
    return false;
  }

  /**
   * Get cartridge suggestions for a cap URN.
   *
   * `capUrn` is parsed via CapUrn.fromString; the parsed-and-
   * re-serialized form is the canonical key into the cap-to-cartridges
   * index. Inside each candidate cartridge we walk its caps via
   * `allCaps()` and match each one with `isEquivalent`. The `op` tag
   * has no functional role — only `in` and `out` predicates participate
   * in dispatch.
   */
  getSuggestionsForCap(capUrn) {
    const requested = CapUrn.fromString(capUrn);
    const normalized = requested.toString();
    const suggestions = [];

    for (const cache of this.caches.values()) {
      const refs = cache.capToCartridges.get(normalized);
      if (!refs) continue;

      for (const ref of refs) {
        const cartridge = cache.cartridges.get(_cacheKey(ref.registryUrl, ref.channel, ref.id));
        if (!cartridge) continue;

        const capInfo = cartridge.allCaps().find(c => {
          let parsed;
          try {
            parsed = CapUrn.fromString(c.urn);
          } catch (_e) {
            return false;
          }
          return parsed.isEquivalent(requested);
        });
        if (!capInfo) continue;

        const pageUrl = cartridge.pageUrl || cache.repoUrl;

        suggestions.push(new CartridgeSuggestion({
          cartridgeId: cartridge.id,
          cartridgeName: cartridge.name,
          cartridgeDescription: cartridge.description,
          capUrn: normalized,
          capTitle: capInfo.title,
          latestVersion: cartridge.version,
          repoUrl: cache.repoUrl,
          pageUrl: pageUrl,
          channel: cartridge.channel,
          registryUrl: cartridge.registryUrl
        }));
      }
    }

    return suggestions;
  }

  /**
   * Get all available cartridges from all repos as
   * `[channel, id, cartridgeInfo]` tuples — the channel is first-class
   * so consumers don't have to look it up separately.
   */
  getAllCartridges() {
    const cartridges = [];
    for (const cache of this.caches.values()) {
      for (const cartridgeInfo of cache.cartridges.values()) {
        cartridges.push([cartridgeInfo.channel, cartridgeInfo.id, cartridgeInfo]);
      }
    }
    return cartridges;
  }

  /**
   * Get all available cap URNs from cartridges
   */
  getAllAvailableCaps() {
    const caps = new Set();
    for (const cache of this.caches.values()) {
      for (const capUrn of cache.capToCartridges.keys()) {
        caps.add(capUrn);
      }
    }
    return Array.from(caps).sort();
  }

  /**
   * Get cartridge info by `(registryUrl, channel, id)`. All three
   * are required — the same id can independently exist across
   * multiple registries × both channels with different metadata.
   * Returns `null` when not found. `registryUrl` is the verbatim
   * URL the cache was indexed under.
   */
  getCartridge(registryUrl, channel, cartridgeId) {
    if (typeof registryUrl !== 'string' || registryUrl.length === 0) {
      throw new Error('getCartridge: registryUrl must be a non-empty string');
    }
    if (channel !== 'release' && channel !== 'nightly') {
      throw new Error(`Invalid channel '${channel}' — must be 'release' or 'nightly'`);
    }
    const key = _cacheKey(registryUrl, channel, cartridgeId);
    // Cache outer key is also the registry URL, so look up directly.
    const cache = this.caches.get(registryUrl);
    if (cache) {
      const cartridge = cache.cartridges.get(key);
      if (cartridge) {
        return cartridge;
      }
    }
    return null;
  }

  /**
   * Get suggestions for missing caps
   */
  getSuggestionsForMissingCaps(availableCaps, requestedCaps) {
    const availableSet = new Set(availableCaps);
    const suggestions = [];

    for (const capUrn of requestedCaps) {
      if (!availableSet.has(capUrn)) {
        suggestions.push(...this.getSuggestionsForCap(capUrn));
      }
    }

    return suggestions;
  }
}

/**
 * Cartridge repository server - serves registry data with queries
 */
/**
 * Distribution channel for a cartridge entry — mirrors capdag's
 * `CartridgeChannel` and the registry's `channels.<channel>` keys.
 *
 * `release` is the user-facing channel; `nightly` is the in-flight
 * channel. Always one of these two strings — no other values are valid.
 */
const CartridgeChannel = Object.freeze({
  Release: 'release',
  Nightly: 'nightly'
});

function _validChannel(c) {
  return c === CartridgeChannel.Release || c === CartridgeChannel.Nightly;
}

/**
 * Reads a channel-partitioned cartridge registry (schema
 * CARTRIDGE_REGISTRY_SCHEMA_VERSION). Both `release`
 * and `nightly` channels are always present (possibly empty); every
 * `CartridgeInfo` returned carries the channel it came from so consumers
 * can render the release/nightly distinction without re-deriving.
 */
/**
 * Order two cartridge version strings by their dotted numeric parts; a
 * missing part, or one that is not a number, counts as 0. The one order
 * cartridge versions have: the registry's latest, and the installed version a
 * host attaches (newestVersionDir).
 *
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function compareVersions(a, b) {
  const partsA = a.split('.').map(x => parseInt(x) || 0);
  const partsB = b.split('.').map(x => parseInt(x) || 0);

  for (let i = 0; i < Math.max(partsA.length, partsB.length); i++) {
    const numA = partsA[i] || 0;
    const numB = partsB[i] || 0;
    if (numA !== numB) {
      return numA - numB;
    }
  }
  return 0;
}

class CartridgeRepoServer {
  constructor(registry) {
    this.registry = registry;
    this.validateRegistry();
  }

  validateRegistry() {
    if (!this.registry) {
      throw new Error('Registry is required');
    }
    if (this.registry.schemaVersion !== CARTRIDGE_REGISTRY_SCHEMA_VERSION) {
      throw new Error(`Unsupported registry schema version: ${this.registry.schemaVersion}. Required: ${CARTRIDGE_REGISTRY_SCHEMA_VERSION}`);
    }
    if (this.registry.registryVersion !== CARTRIDGE_REGISTRY_VERSION) {
      throw new Error(`Unsupported cartridge registry version: ${this.registry.registryVersion}. This build speaks v${CARTRIDGE_REGISTRY_VERSION}.`);
    }
    if (typeof this.registry.fabricRegistryUrl !== 'string' || this.registry.fabricRegistryUrl.length === 0) {
      throw new Error('Registry must declare a non-empty `fabricRegistryUrl` (the fabric its caps resolve against)');
    }
    if (typeof this.registry.registryUrl !== 'string' || this.registry.registryUrl.length === 0) {
      throw new Error('Registry must have a non-empty top-level `registryUrl` field (self-referential URL)');
    }
    const channels = this.registry.channels;
    if (!channels || typeof channels !== 'object') {
      throw new Error('Registry must have a channels object');
    }
    for (const ch of [CartridgeChannel.Release, CartridgeChannel.Nightly]) {
      const entry = channels[ch];
      if (!entry || typeof entry !== 'object') {
        throw new Error(`Registry must have channels.${ch}`);
      }
      if (!entry.cartridges || typeof entry.cartridges !== 'object') {
        throw new Error(`Registry: channels.${ch}.cartridges must be an object`);
      }
    }
  }

  validateVersionData(channel, id, version, versionData) {
    if (!Array.isArray(versionData.builds) || versionData.builds.length === 0) {
      throw new Error(`Cartridge ${id} (${channel}) v${version}: no builds`);
    }
    for (let i = 0; i < versionData.builds.length; i++) {
      const build = versionData.builds[i];
      if (!build.platform) {
        throw new Error(`Cartridge ${id} (${channel}) v${version}: build[${i}] missing platform`);
      }
      const where = `Cartridge ${id} (${channel}) v${version}: build[${i}] (${build.platform})`;
      if (build.fabricManifestVersion === undefined) {
        throw new Error(`${where} declares no \`fabricManifestVersion\``);
      }
      if (!Number.isInteger(build.fabricManifestVersion) || build.fabricManifestVersion < 0) {
        throw new Error(`${where} declares \`fabricManifestVersion\` ${JSON.stringify(build.fabricManifestVersion)}, which is not a manifest version`);
      }
      if (build.fabricManifestVersion === 0) {
        throw new Error(`${where} records fabric manifest 0, which names no manifest; a build is built against manifest 1 or later`);
      }
      if (build.packages === undefined) {
        throw new Error(`${where} declares no \`packages\``);
      }
      if (!Array.isArray(build.packages)) {
        throw new Error(`${where} declares \`packages\` as something other than a list`);
      }
      if (build.packages.length === 0) {
        throw new Error(`${where} ships no packages`);
      }
      build.packages.forEach((pkg, j) => {
        if (!pkg.name) {
          throw new Error(`${where} package[${j}] missing name`);
        }
        if (!pkg.url) {
          throw new Error(`${where} package[${j}] (${pkg.name}) missing url`);
        }
        if (pkg.format === undefined) {
          throw new Error(`${where} package[${j}] declares no \`format\``);
        }
        if (!pkg.format) {
          throw new Error(`${where} package[${j}] (${pkg.name}) missing format`);
        }
      });
    }
  }

  /**
   * Convert one channel-entry into a flat CartridgeInfo. Throws if the
   * entry's `latestVersion` is not present in `versions` or if the
   * latest version's builds are malformed.
   */
  _entryToCartridgeInfo(channel, id, cartridge) {
    const latestVersion = cartridge.latestVersion;
    const versionData = cartridge.versions[latestVersion];
    if (!versionData) {
      throw new Error(`Cartridge ${id} (${channel}): latestVersion ${latestVersion} not found in versions`);
    }
    this.validateVersionData(channel, id, latestVersion, versionData);

    const availableVersions = Object.keys(cartridge.versions).sort((a, b) => compareVersions(b, a));

    if (!Array.isArray(cartridge.cap_groups)) {
      throw new Error(`Cartridge ${id} (${channel}): missing cap_groups array`);
    }

    return {
      id,
      name: cartridge.name,
      version: latestVersion,
      description: cartridge.description,
      author: cartridge.author,
      pageUrl: cartridge.pageUrl || '',
      teamId: cartridge.teamId,
      signedAt: versionData.releaseDate,
      minAppVersion: versionData.minAppVersion || cartridge.minAppVersion,
      cap_groups: cartridge.cap_groups,
      categories: cartridge.categories,
      tags: cartridge.tags,
      versions: cartridge.versions,
      availableVersions,
      channel,
      // Stamp the manifest's self-referential URL onto every entry —
      // verbatim from the registry. Identity comparison downstream is
      // byte equality.
      registryUrl: this.registry.registryUrl
    };
  }

  /**
   * Walk both channels and emit a flat array of CartridgeInfo. Release
   * entries appear before nightly entries — UIs that paint in array
   * order get the user-facing channel at the top by default.
   */
  transformToCartridgeArray() {
    const out = [];
    for (const channel of [CartridgeChannel.Release, CartridgeChannel.Nightly]) {
      const map = (this.registry.channels[channel].cartridges) || {};
      for (const [id, cartridge] of Object.entries(map)) {
        out.push(this._entryToCartridgeInfo(channel, id, cartridge));
      }
    }
    return out;
  }

  /**
   * Get all cartridges (API response format) — both channels.
   */
  getCartridges() {
    return { cartridges: this.transformToCartridgeArray() };
  }

  /**
   * Get cartridge by `(channel, id)`. Channel is required because the
   * same id can independently exist in both channels. Returns
   * `undefined` if the cartridge isn't in the requested channel.
   */
  getCartridgeById(channel, id) {
    if (!_validChannel(channel)) {
      throw new Error(`Invalid channel '${channel}' — must be 'release' or 'nightly'`);
    }
    const cartridge = this.registry.channels[channel].cartridges[id];
    if (!cartridge) return undefined;
    return this._entryToCartridgeInfo(channel, id, cartridge);
  }

  /**
   * Search cartridges by free-text query across both channels.
   *
   * Matches against cartridge name, description, tags, and cap titles.
   * Cap URN strings are not substring-matched: a cap URN is a tagged
   * identifier and substring matching against it is a category error.
   * Use `getCartridgesByCap` to look up cartridges that provide a
   * specific cap.
   */
  searchCartridges(query) {
    const cartridges = this.transformToCartridgeArray();
    const lowerQuery = query.toLowerCase();
    return cartridges.filter(p => {
      const allCaps = (p.cap_groups || []).flatMap(g => g.caps || []);
      return p.name.toLowerCase().includes(lowerQuery) ||
        p.description.toLowerCase().includes(lowerQuery) ||
        p.tags.some(t => t.toLowerCase().includes(lowerQuery)) ||
        allCaps.some(c => c.title.toLowerCase().includes(lowerQuery));
    });
  }

  /**
   * Get cartridges by category — both channels.
   */
  getCartridgesByCategory(category) {
    const cartridges = this.transformToCartridgeArray();
    return cartridges.filter(p => p.categories.includes(category));
  }

  /**
   * Get every cartridge with a cap that can SERVE the requested URN.
   *
   * The request URN is parsed via CapUrn.fromString; each declared
   * cartridge cap is parsed too and asked `isDispatchable` — "can this
   * declared candidate serve the request?" (it takes at least what is
   * sent, gives at least what is needed, has the tags asked for; a side the
   * request leaves open is not asked about). This is deliberately looser
   * than the equivalence used to resolve an alias to its exact cap: here
   * everything capable is enumerated. A malformed input URN throws; a
   * malformed declared URN in the registry also throws (registry corruption
   * is not a fallback condition).
   */
  getCartridgesByCap(capUrn) {
    const requested = CapUrn.fromString(capUrn);
    const cartridges = this.transformToCartridgeArray();
    return cartridges.filter(p =>
      (p.cap_groups || []).some(g =>
        (g.caps || []).some(c => {
          const declared = CapUrn.fromString(c.urn);
          return declared.isDispatchable(requested);
        })
      )
    );
  }
}

// ============================================================================
// Bifaci — cartridge attachment & runtime identity types
// ============================================================================

/**
 * Format discriminator for release-key certificates.
 * Mirrors Rust `RELEASE_KEY_CERT_FORMAT` (bifaci/release_cert.rs).
 *
 * THE WIRE FORMAT IS NOT A PRODUCT NAME. Every verifier — this library, the
 * desktop clients' in-process verifiers, the publisher — must compare against
 * THIS constant. A client that keeps its own copy can be renamed away from the
 * protocol by a search-and-replace, verify nothing, and report the registry as
 * unreachable; that is exactly what happened, and it is why these live here.
 */
const RELEASE_KEY_CERT_FORMAT = 'machinefabric-release-key-cert/1';

/** Format discriminator for manifest signature envelopes.
 *  Mirrors Rust `MANIFEST_SIG_FORMAT`. */
const MANIFEST_SIG_FORMAT = 'machinefabric-manifest-sig/1';

/** Format discriminator for charter signature envelopes — its own word, so no
 *  signed manifest can be passed off as a charter. Mirrors Rust
 *  `CHARTER_SIG_FORMAT`. */
const CHARTER_SIG_FORMAT = 'machinefabric-charter-sig/1';

/**
 * What a consumer concluded about a cartridge registry.
 * Mirrors Rust `RegistryVerdictState` (bifaci/registry_verdict.rs).
 *
 * A REGISTRY IS NOT A CARTRIDGE: this is one fact per registry URL, shared by
 * every cartridge that claims provenance from it. The vocabulary separates the
 * two things a consumer can conclude — that it could not get an answer
 * (OFFLINE, UNREACHABLE, HTTP_ERROR, MALFORMED) and that it got one and refused
 * it (UNCHARTERED, UNSIGNED, UNTRUSTED, UNVERIFIABLE) — because those have opposite
 * remedies.
 */
const RegistryVerdictState = Object.freeze({
  // Fetched, chain-verified and parsed. The only state that lets a cartridge
  // from this registry attach.
  VERIFIED: 'verified',
  // No verdict yet — the first check has not run. NOT a failure.
  PENDING: 'pending',
  // The consumer's own network policy forbade the request. The remedy is a
  // setting, not the network.
  OFFLINE: 'offline',
  // DNS, refused, timeout, TLS. The only state where "check your connection"
  // is sound advice.
  UNREACHABLE: 'unreachable',
  // The registry answered with an HTTP error; the status travels with it.
  HTTP_ERROR: 'http_error',
  // The registry answered with a body this build cannot read as a manifest.
  MALFORMED: 'malformed',
  // Nothing is at `<anchor>/charter.json` — the URL is not a registry
  // MachineFabric chartered, and nothing it serves is used. A charter that IS
  // there and is refused is UNTRUSTED or UNVERIFIABLE, with a charter_ reason.
  UNCHARTERED: 'unchartered',
  // No signature sidecar where one is required.
  UNSIGNED: 'unsigned',
  // The chain was evaluated and REJECTED — the registry's problem.
  UNTRUSTED: 'untrusted',
  // The chain could NOT be evaluated: a format this build does not implement.
  // Our problem, remedied by updating the client — never by distrusting the
  // registry, and never by checking the network.
  UNVERIFIABLE: 'unverifiable',
  // This build bakes no trust anchors, so there is no regime to verify against
  // and the manifest was accepted without proof. A development build, and only
  // ever that. It permits attachment — a dev build has to work — and is a
  // SEPARATE state rather than being reported as VERIFIED, because "we checked
  // and it passed" and "we did not check" are different facts.
  UNENFORCED: 'unenforced',
});

/**
 * WHAT TO DO ABOUT A REGISTRY IN A GIVEN STATE. Mirrors Rust `RegistryRemedy`.
 *
 * The remedy follows from the state and nothing else. It used to be a sentence
 * glued onto the failure message at the point the record was built — "Check the
 * network connection and try again." — appended whatever the cause, so a
 * signature a build could not read sent operators to their router. A remedy
 * asserted as fact regardless of what failed is worse than none.
 *
 * This is the ACTION, not its wording: a CLI prints a line, a desktop client
 * offers a control. Both derive them from here.
 */
const RegistryRemedy = Object.freeze({
  // Nothing to do — the registry verified.
  NONE: 'none',
  // A check is in flight and will answer on its own.
  WAIT: 'wait',
  // The machine cannot reach the registry. Check the connection.
  CHECK_NETWORK: 'check_network',
  // This build was told not to go out. Change the network policy.
  CHANGE_NETWORK_POLICY: 'change_network_policy',
  // The registry answered badly; it is the registry's side to fix.
  RETRY_LATER: 'retry_later',
  // This build cannot read the registry's signature format. Update the client —
  // the registry is not at fault and the network is not involved.
  UPDATE_CLIENT: 'update_client',
  // The registry's answer was rejected. Do not proceed.
  DO_NOT_PROCEED: 'do_not_proceed',
});

const _REGISTRY_REMEDY_BY_STATE = Object.freeze({
  verified: RegistryRemedy.NONE,
  pending: RegistryRemedy.WAIT,
  offline: RegistryRemedy.CHANGE_NETWORK_POLICY,
  unreachable: RegistryRemedy.CHECK_NETWORK,
  http_error: RegistryRemedy.RETRY_LATER,
  malformed: RegistryRemedy.RETRY_LATER,
  unchartered: RegistryRemedy.DO_NOT_PROCEED,
  unsigned: RegistryRemedy.DO_NOT_PROCEED,
  untrusted: RegistryRemedy.DO_NOT_PROCEED,
  unverifiable: RegistryRemedy.UPDATE_CLIENT,
  unenforced: RegistryRemedy.NONE,
});

/** The one thing to do about a registry in this state. */
function registryVerdictRemedy(state) {
  const remedy = _REGISTRY_REMEDY_BY_STATE[state];
  if (remedy === undefined) {
    throw new Error(`unknown registry verdict state '${state}'`);
  }
  return remedy;
}

/** Why a signature chain failed. Mirrors Rust `ChainFailureReason`. */
const ChainFailureReason = Object.freeze({
  MALFORMED_ENVELOPE: 'malformed_envelope',
  UNSUPPORTED_ENVELOPE_FORMAT: 'unsupported_envelope_format',
  MALFORMED_CERTIFICATE: 'malformed_certificate',
  UNSUPPORTED_CERTIFICATE_FORMAT: 'unsupported_certificate_format',
  EMPTY_CERTIFICATE_LIST: 'empty_certificate_list',
  INSUFFICIENT_ROOT_SIGNATURES: 'insufficient_root_signatures',
  EXPIRED_CERTIFICATE: 'expired_certificate',
  NOT_YET_VALID_CERTIFICATE: 'not_yet_valid_certificate',
  ENVIRONMENT_MISMATCH: 'environment_mismatch',
  KEY_ID_MISMATCH: 'key_id_mismatch',
  NO_AUTHORIZING_CERTIFICATE: 'no_authorizing_certificate',
  MANIFEST_SIGNATURE_INVALID: 'manifest_signature_invalid',
  // The registry's charter is not a charter document, or breaks its shape.
  CHARTER_MALFORMED: 'charter_malformed',
  // The charter declares a format this build does not read.
  CHARTER_UNSUPPORTED_FORMAT: 'charter_unsupported_format',
  // The charter's signature does not verify over its bytes.
  CHARTER_SIGNATURE_INVALID: 'charter_signature_invalid',
  // The charter is for another anchor than the one asked.
  CHARTER_ANCHOR_MISMATCH: 'charter_anchor_mismatch',
  // The charter is for another kind of registry.
  CHARTER_KIND_MISMATCH: 'charter_kind_mismatch',
  // The charter's registry is signed under another environment than this build verifies.
  CHARTER_ENVIRONMENT_MISMATCH: 'charter_environment_mismatch',
  // The cartridge registry's charter names another fabric than this client's.
  CHARTER_FABRIC_MISMATCH: 'charter_fabric_mismatch',
  // The charter is issued in the future.
  CHARTER_NOT_YET_VALID: 'charter_not_yet_valid',
  // The charter's own validity has ended.
  CHARTER_EXPIRED: 'charter_expired',
  // A stored charter is in a folder not named for its slug.
  CHARTER_FOLDER_MISMATCH: 'charter_folder_mismatch',
  // The charter names a slug another registry's charter already holds.
  // Charters are unique by slug where they are issued; two with one slug is
  // an invalid state, and neither is given the other's folder.
  CHARTER_SLUG_TAKEN: 'charter_slug_taken',
});

const REGISTRY_VERDICT_STATES = Object.freeze(Object.values(RegistryVerdictState));
const CHAIN_FAILURE_REASONS = Object.freeze(Object.values(ChainFailureReason));

/** The reasons that mean the chain could not be EVALUATED, as opposed to being
 *  evaluated and rejected. */
const UNEVALUABLE_CHAIN_FAILURES = Object.freeze([
  ChainFailureReason.MALFORMED_ENVELOPE,
  ChainFailureReason.UNSUPPORTED_ENVELOPE_FORMAT,
  ChainFailureReason.MALFORMED_CERTIFICATE,
  ChainFailureReason.UNSUPPORTED_CERTIFICATE_FORMAT,
  ChainFailureReason.EMPTY_CERTIFICATE_LIST,
  ChainFailureReason.CHARTER_MALFORMED,
  ChainFailureReason.CHARTER_UNSUPPORTED_FORMAT,
]);

/**
 * The verdict a chain failure produces.
 *
 * Could the chain be evaluated at all? A format this build does not implement
 * means no judgement was reached (UNVERIFIABLE — update the client). Anything
 * else means the chain WAS judged and found wanting (UNTRUSTED — do not
 * proceed). Leaving this decision to each consumer is how one client reported
 * an unreadable signature format as a network outage.
 */
function registryVerdictStateForChainFailure(reason) {
  if (!CHAIN_FAILURE_REASONS.includes(reason)) {
    throw new Error(`unknown chain failure reason '${reason}'`);
  }
  return UNEVALUABLE_CHAIN_FAILURES.includes(reason)
    ? RegistryVerdictState.UNVERIFIABLE
    : RegistryVerdictState.UNTRUSTED;
}

/** Whether a cartridge from a registry in this state may attach. */
function registryVerdictPermitsAttachment(state) {
  if (!REGISTRY_VERDICT_STATES.includes(state)) {
    throw new Error(`unknown registry verdict state '${state}'`);
  }
  return state === RegistryVerdictState.VERIFIED || state === RegistryVerdictState.UNENFORCED;
}

/** Whether the state is a refusal of an answer we DID get. Never changes on retry. */
function registryVerdictIsTrustFailure(state) {
  if (!REGISTRY_VERDICT_STATES.includes(state)) {
    throw new Error(`unknown registry verdict state '${state}'`);
  }
  return state === RegistryVerdictState.UNCHARTERED
    || state === RegistryVerdictState.UNSIGNED
    || state === RegistryVerdictState.UNTRUSTED
    || state === RegistryVerdictState.UNVERIFIABLE;
}

/** Whether an unattended retry could plausibly reach a different verdict. */
function registryVerdictIsTransient(state) {
  if (!REGISTRY_VERDICT_STATES.includes(state)) {
    throw new Error(`unknown registry verdict state '${state}'`);
  }
  return state === RegistryVerdictState.PENDING
    || state === RegistryVerdictState.UNREACHABLE
    || state === RegistryVerdictState.HTTP_ERROR
    || state === RegistryVerdictState.MALFORMED;
}

/**
 * What a consumer concluded about one registry, and why.
 * Mirrors Rust `RegistryVerdict`.
 *
 * Illegal combinations are unrepresentable: the constructors take exactly what
 * their state requires and `validate()` refuses every contradiction, so a
 * verdict that says "http_error" without a status, or "verified" with a failure
 * detail, is refused at the boundary instead of rendered as a contradiction.
 */
class RegistryVerdict {
  constructor(registryUrl, state, detail, httpStatus, chainFailure, checkedAtUnixSeconds) {
    this.registry_url = registryUrl;
    this.state = state;
    this.detail = detail;
    this.http_status = httpStatus === undefined ? null : httpStatus;
    this.chain_failure = chainFailure === undefined ? null : chainFailure;
    this.checked_at_unix_seconds = checkedAtUnixSeconds;
    this.validate();
  }

  static verified(registryUrl, checkedAtUnixSeconds) {
    return new RegistryVerdict(registryUrl, RegistryVerdictState.VERIFIED, '', null, null, checkedAtUnixSeconds);
  }

  /** This build bakes no trust anchors: the manifest was accepted without
   *  proof, and says so rather than claiming it verified. */
  static unenforced(registryUrl, checkedAtUnixSeconds) {
    return new RegistryVerdict(registryUrl, RegistryVerdictState.UNENFORCED, '', null, null, checkedAtUnixSeconds);
  }

  /** No verdict yet. Carries no time, because nothing has been checked. */
  static pending(registryUrl) {
    return new RegistryVerdict(registryUrl, RegistryVerdictState.PENDING, '', null, null, 0);
  }

  /** A state carrying only a detail line: OFFLINE, UNREACHABLE, MALFORMED, UNCHARTERED, UNSIGNED. */
  static stated(registryUrl, state, detail, checkedAtUnixSeconds) {
    return new RegistryVerdict(registryUrl, state, detail, null, null, checkedAtUnixSeconds);
  }

  static httpError(registryUrl, status, detail, checkedAtUnixSeconds) {
    return new RegistryVerdict(registryUrl, RegistryVerdictState.HTTP_ERROR, detail, status, null, checkedAtUnixSeconds);
  }

  /** A signature chain that failed. The state FOLLOWS from the reason, so a
   *  caller cannot file an unreadable format as a rejected key. */
  static chainFailed(registryUrl, reason, detail, checkedAtUnixSeconds) {
    return new RegistryVerdict(
      registryUrl,
      registryVerdictStateForChainFailure(reason),
      detail,
      null,
      reason,
      checkedAtUnixSeconds,
    );
  }

  validate() {
    if (typeof this.registry_url !== 'string' || this.registry_url.length === 0) {
      throw new Error('a registry verdict must name the registry it is about');
    }
    if (!REGISTRY_VERDICT_STATES.includes(this.state)) {
      throw new Error(`unknown registry verdict state '${this.state}'`);
    }
    if (typeof this.detail !== 'string') {
      throw new Error('a registry verdict detail must be a string');
    }
    const statesNoFailure = this.state === RegistryVerdictState.VERIFIED
      || this.state === RegistryVerdictState.PENDING
      || this.state === RegistryVerdictState.UNENFORCED;
    if (statesNoFailure && this.detail.length > 0) {
      throw new Error(`a '${this.state}' verdict states no failure, so it carries no detail (got ${JSON.stringify(this.detail)})`);
    }
    if (!statesNoFailure && this.detail.length === 0) {
      throw new Error(`a '${this.state}' verdict must carry the detail that explains it`);
    }
    if (this.state === RegistryVerdictState.HTTP_ERROR) {
      if (!Number.isInteger(this.http_status)) {
        throw new Error("an 'http_error' verdict must carry the status the registry answered with");
      }
    } else if (this.http_status !== null) {
      throw new Error(`only an 'http_error' verdict carries an HTTP status (got one on '${this.state}')`);
    }
    const chainStates = this.state === RegistryVerdictState.UNTRUSTED
      || this.state === RegistryVerdictState.UNVERIFIABLE;
    if (chainStates) {
      if (this.chain_failure === null) {
        throw new Error(`a '${this.state}' verdict must carry the chain failure reason that produced it`);
      }
      if (registryVerdictStateForChainFailure(this.chain_failure) !== this.state) {
        throw new Error(`only a trust failure carries a chain failure reason (got one on '${this.state}')`);
      }
    } else if (this.chain_failure !== null) {
      throw new Error(`only a trust failure carries a chain failure reason (got one on '${this.state}')`);
    }
    if (!Number.isFinite(this.checked_at_unix_seconds)) {
      throw new Error('a registry verdict must say when it was reached');
    }
  }

  permitsAttachment() {
    return registryVerdictPermitsAttachment(this.state);
  }

  /**
   * WHETHER TWO VERDICTS SAY THE SAME THING ABOUT THE REGISTRY.
   *
   * Not a deep-equality check. A verdict carries `checked_at_unix_seconds`,
   * which is provenance about the CHECK and not about the registry — so a
   * consumer asking "did this change?" by comparing whole verdicts is told yes
   * on every re-check, forever. Both desktop clients asked exactly that to
   * decide whether to re-run cartridge discovery, and the answer drove a loop
   * that left the engine discovering cartridges and never reaching ready.
   */
  statesTheSameAs(other) {
    if (!(other instanceof RegistryVerdict)) {
      throw new Error('statesTheSameAs compares two registry verdicts');
    }
    return this.registry_url === other.registry_url
      && this.state === other.state
      && this.detail === other.detail
      && this.http_status === other.http_status
      && this.chain_failure === other.chain_failure;
  }

  toJSON() {
    return {
      registry_url: this.registry_url,
      state: this.state,
      detail: this.detail,
      http_status: this.http_status,
      chain_failure: this.chain_failure,
      checked_at_unix_seconds: this.checked_at_unix_seconds,
    };
  }

  static fromJSON(d) {
    return new RegistryVerdict(
      d.registry_url,
      d.state,
      d.detail,
      d.http_status === undefined ? null : d.http_status,
      d.chain_failure === undefined ? null : d.chain_failure,
      d.checked_at_unix_seconds,
    );
  }
}

/**
 * Reasons why a cartridge attachment attempt failed.
 * Mirrors Rust CartridgeAttachmentErrorKind.
 */
const CartridgeAttachmentErrorKind = Object.freeze({
  INCOMPATIBLE: 'incompatible',
  MANIFEST_INVALID: 'manifest_invalid',
  HANDSHAKE_FAILED: 'handshake_failed',
  IDENTITY_REJECTED: 'identity_rejected',
  ENTRY_POINT_MISSING: 'entry_point_missing',
  QUARANTINED: 'quarantined',
  // On-disk install context disagrees with the cartridge.json the cartridge
  // declares — its registry folder's charter names another registry, the
  // channel folder doesn't match the manifest's channel, or a bundled-cartridge
  // integrity proof failed. Structurally well-formed but cannot be trusted
  // because its placement on disk does not match what it claims to be.
  // Recovery is "reinstall".
  MISPLACED: 'misplaced',
  // The cartridge's registry verified, and does not list this
  // (channel, id, version): the artefact says it came from somewhere that has
  // never heard of it. Recovery is "wait for the publish, or rebuild as dev".
  NOT_LISTED: 'not_listed',
  // Operator explicitly disabled this cartridge through the host UI.
  DISABLED: 'disabled',
  // The cartridge declares a non-null registry_url and that registry's verdict
  // does not permit attaching (registryVerdictPermitsAttachment), so its
  // provenance claim is unconfirmed. WHY belongs to
  // the registry, not the cartridge — consumers join on registry_url and read
  // the RegistryVerdict, which is one fact per registry rather than one per
  // cartridge that claims it.
  REGISTRY_UNVERIFIED: 'registry_unverified',
  // The cartridge has not greeted its host yet: it is being started for the first
  // time, to see what it can do, and is held back until it has said so. Nothing is
  // to be done.
  AWAITS_GREETING: 'awaits_greeting',
  // The cartridge was built against a different fabric registry manifest
  // version than this host is pinned to.
  FABRIC_MANIFEST_VERSION_MISMATCH: 'fabric_manifest_version_mismatch',
  // Another artifact of this cartridge's full identity (registry, channel, id,
  // version and directory SHA-256) is on the same host. A call is addressed to
  // a cartridge by its identity, so the two cannot be addressed apart and the
  // host attaches neither: each carries this kind, naming the identity and
  // where both are. Recovery is "remove one of them".
  DUPLICATE: 'duplicate',
});

/**
 * Describes a failed cartridge attachment attempt.
 * Mirrors Rust CartridgeAttachmentError.
 */
class CartridgeAttachmentError {
  /**
   * @param {string} kind - CartridgeAttachmentErrorKind value
   * @param {string} message - Human-readable error message
   * @param {number|null} detectedAtUnixSeconds - Unix timestamp of detection
   */
  constructor(kind, message, detectedAtUnixSeconds) {
    this.kind = kind;
    this.message = message;
    this.detected_at_unix_seconds = detectedAtUnixSeconds;
  }

  toJSON() {
    return {
      kind: this.kind,
      message: this.message,
      detected_at_unix_seconds: this.detected_at_unix_seconds,
    };
  }

  static fromJSON(d) {
    return new CartridgeAttachmentError(d.kind, d.message, d.detected_at_unix_seconds);
  }
}

/**
 * Runtime statistics for a running (or stopped) cartridge process.
 * Mirrors Rust CartridgeRuntimeStats.
 */
class CartridgeRuntimeStats {
  /**
   * @param {Object} opts
   * @param {boolean} [opts.running=false]
   * @param {number|null} [opts.pid=null]
   * @param {number} [opts.activeRequestCount=0]
   * @param {number} [opts.peerRequestCount=0]
   * @param {number} [opts.memoryFootprintMb=0]
   * @param {number} [opts.memoryRssMb=0]
   * @param {number|null} [opts.lastHeartbeatUnixSeconds=null]
   * @param {number} [opts.restartCount=0]
   */
  constructor({
    running = false,
    pid = null,
    activeRequestCount = 0,
    peerRequestCount = 0,
    memoryFootprintMb = 0,
    memoryRssMb = 0,
    lastHeartbeatUnixSeconds = null,
    restartCount = 0,
  } = {}) {
    this.running = running;
    this.pid = pid;
    this.active_request_count = activeRequestCount;
    this.peer_request_count = peerRequestCount;
    this.memory_footprint_mb = memoryFootprintMb;
    this.memory_rss_mb = memoryRssMb;
    this.last_heartbeat_unix_seconds = lastHeartbeatUnixSeconds;
    this.restart_count = restartCount;
  }

  /** Convenience constructor for a cartridge that is not running. */
  static notRunning() {
    return new CartridgeRuntimeStats();
  }

  toJSON() {
    const obj = { running: this.running };
    if (this.pid !== null) obj.pid = this.pid;
    if (this.active_request_count) obj.active_request_count = this.active_request_count;
    if (this.peer_request_count) obj.peer_request_count = this.peer_request_count;
    if (this.memory_footprint_mb) obj.memory_footprint_mb = this.memory_footprint_mb;
    if (this.memory_rss_mb) obj.memory_rss_mb = this.memory_rss_mb;
    if (this.last_heartbeat_unix_seconds !== null) obj.last_heartbeat_unix_seconds = this.last_heartbeat_unix_seconds;
    if (this.restart_count) obj.restart_count = this.restart_count;
    return obj;
  }

  static fromJSON(d) {
    return new CartridgeRuntimeStats({
      running: d.running || false,
      pid: d.pid !== undefined ? d.pid : null,
      activeRequestCount: d.active_request_count || 0,
      peerRequestCount: d.peer_request_count || 0,
      memoryFootprintMb: d.memory_footprint_mb || 0,
      memoryRssMb: d.memory_rss_mb || 0,
      lastHeartbeatUnixSeconds: d.last_heartbeat_unix_seconds !== undefined ? d.last_heartbeat_unix_seconds : null,
      restartCount: d.restart_count || 0,
    });
  }
}

/**
 * An installed cartridge as its host announces it: attached, with what it can
 * do; or not attached, with why. The host has decided, so there is nothing in
 * between, and a record of neither shape is refused.
 * Mirrors Rust InstalledCartridgeRecord.
 */
class InstalledCartridgeRecord {
  /**
   * @param {Object} opts
   * @param {string|null} [opts.registryUrl=null]
   * @param {string} opts.channel
   * @param {string} opts.id
   * @param {string} opts.version
   * @param {string} opts.sha256
   * @param {Array<Object>} [opts.capGroups=[]] - An attached cartridge's manifest cap_groups; each element is `{name, caps, adapter_urns}`. None on one that is not attached.
   * @param {CartridgeAttachmentError|null} [opts.attachmentError=null] - Why the cartridge may not be used; null when it is attached.
   * @param {Array<string>} [opts.declaredCaps=[]] - The caps, as URNs, its host knows a cartridge that is not attached declares. Nothing is routed by them.
   * @param {CartridgeRuntimeStats|null} [opts.runtimeStats=null]
   */
  constructor({ registryUrl = null, channel, id, version, sha256, capGroups = [], attachmentError = null, declaredCaps = [], runtimeStats = null }) {
    if (attachmentError !== null && capGroups.length > 0) {
      throw new Error(`cartridge '${id}' carries both an attachment error and cap_groups: one that is not attached has no caps to route to`);
    }
    if (attachmentError === null && declaredCaps.length > 0) {
      throw new Error(`cartridge '${id}' is attached and carries declared_caps: its caps are its cap_groups`);
    }
    this.registry_url = registryUrl;
    this.channel = channel;
    this.id = id;
    this.version = version;
    this.sha256 = sha256;
    this.cap_groups = capGroups;
    this.attachment_error = attachmentError;
    this.declared_caps = declaredCaps;
    this.runtime_stats = runtimeStats;
  }

  toJSON() {
    const obj = {
      // Always there, null for a dev cartridge: a record without it is refused.
      registry_url: this.registry_url,
      channel: this.channel,
      id: this.id,
      version: this.version,
      sha256: this.sha256,
    };
    if (this.cap_groups.length > 0) obj.cap_groups = this.cap_groups;
    if (this.attachment_error !== null) obj.attachment_error = this.attachment_error.toJSON();
    if (this.declared_caps.length > 0) obj.declared_caps = this.declared_caps;
    if (this.runtime_stats !== null) obj.runtime_stats = this.runtime_stats.toJSON();
    return obj;
  }

  static fromJSON(d) {
    if (d.registry_url === undefined) {
      throw new Error(`cartridge '${d.id}' is missing registry_url: null for a dev install, its registry's URL otherwise`);
    }
    if ('lifecycle' in d) {
      throw new Error(`cartridge '${d.id}' carries a lifecycle: a host announces only what it has decided, attached or not with why`);
    }
    const refused = d.attachment_error !== undefined && d.attachment_error !== null;
    if (refused && 'cap_groups' in d) {
      throw new Error(`cartridge '${d.id}' carries both attachment_error and cap_groups: one that is not attached has no caps to route to`);
    }
    if (!refused && 'declared_caps' in d) {
      throw new Error(`cartridge '${d.id}' is attached and carries declared_caps: its caps are its cap_groups`);
    }
    return new InstalledCartridgeRecord({
      registryUrl: d.registry_url,
      channel: d.channel,
      id: d.id,
      version: d.version,
      sha256: d.sha256,
      capGroups: d.cap_groups ?? [],
      attachmentError: refused ? CartridgeAttachmentError.fromJSON(d.attachment_error) : null,
      declaredCaps: d.declared_caps ?? [],
      runtimeStats: d.runtime_stats ? CartridgeRuntimeStats.fromJSON(d.runtime_stats) : null,
    });
  }

  /**
   * Flat de-duplicated cap-URN view across this cartridge's groups,
   * preserving first-seen order.
   * @returns {Array<string>}
   */
  capUrns() {
    const seen = new Set();
    const out = [];
    for (const group of this.cap_groups) {
      const caps = (group && Array.isArray(group.caps)) ? group.caps : [];
      for (const cap of caps) {
        const urn = (cap && typeof cap.urn === 'string') ? cap.urn : '';
        if (!urn || seen.has(urn)) continue;
        seen.add(urn);
        out.push(urn);
      }
    }
    return out;
  }
}

// ============================================================================
// Cartridge discovery — on-disk scan + identity validation + HELLO probe
// ============================================================================
//
// Mirrors capdag::cartridge_discovery plus its dependencies
// capdag::bifaci::cartridge_json (CartridgeJson, hash_cartridge_directory) and
// the registry folders of capdag::bifaci::charter.
//
// This is the single source of truth for classifying each installed cartridge
// version directory as attachable (`directory`) or `incompatible`. Node
// built-ins (`fs`, `path`, `crypto`, `child_process`) are required lazily
// inside the functions so the browser bundle — which never performs disk
// discovery — never references them.

/**
 * How a cartridge was installed. Exactly ONE value is semantic: BUNDLE
 * selects the bundled-cartridge integrity path at discovery. Every other
 * value is provenance telemetry, and the vocabulary GROWS as installers do —
 * so an unrecognized spelling is preserved verbatim on the record and
 * round-trips, never failing the cartridge.json parse. Mirrors Rust
 * CartridgeInstallSource; the on-disk JSON uses snake_case values.
 */
const CartridgeInstallSource = Object.freeze({
  REGISTRY: 'registry',
  DEV: 'dev',
  BUNDLE: 'bundle',
  APP_INSTALLER: 'app_installer',
});

/**
 * Error kinds for CartridgeJson reading/validation. Mirrors the variants of
 * Rust CartridgeJsonError. `REGISTRY_FOLDER_MISMATCH` is the charter-rule
 * failure that discovery maps to MISPLACED.
 */
const CartridgeJsonErrorKind = Object.freeze({
  NOT_FOUND: 'not_found',
  READ_FAILED: 'read_failed',
  INVALID_JSON: 'invalid_json',
  ENTRY_POINT_MISSING: 'entry_point_missing',
  ENTRY_POINT_NOT_EXECUTABLE: 'entry_point_not_executable',
  ENTRY_PATH_ESCAPE: 'entry_path_escape',
  REGISTRY_FOLDER_MISMATCH: 'registry_folder_mismatch',
});

/**
 * Error thrown by CartridgeJson.readFromDir. Carries a structured `kind` so
 * discovery can map a folder mismatch to MISPLACED and everything else
 * to MANIFEST_INVALID. Mirrors Rust CartridgeJsonError.
 */
class CartridgeJsonError extends Error {
  constructor(kind, message) {
    super(message);
    this.name = 'CartridgeJsonError';
    this.kind = kind;
  }
}

/**
 * Install-context metadata stored in `cartridge.json` inside each cartridge
 * version directory. Mirrors capdag::bifaci::cartridge_json::CartridgeJson.
 *
 * Identity tuple: `(registryUrl, channel, name, version)`. `registryUrl` is
 * required-but-nullable: a MISSING `registry_url` key is a parse error
 * (forces the new schema across every install path); only `null` means dev.
 */
class CartridgeJson {
  /**
   * @param {Object} fields
   */
  constructor(fields) {
    this.name = fields.name;
    this.version = fields.version;
    this.channel = fields.channel;
    this.registryUrl = fields.registryUrl;
    this.entry = fields.entry;
    this.installedAt = fields.installedAt;
    this.installedFrom = fields.installedFrom !== undefined ? fields.installedFrom : null;
    this.sourceUrl = fields.sourceUrl || '';
    this.packageSha256 = fields.packageSha256 || '';
    this.packageSize = fields.packageSize || 0;
    this.fabricManifestVersion = fields.fabricManifestVersion || 0;
  }

  /**
   * Parse a cartridge.json object. Enforces the "required-but-nullable"
   * contract on `registry_url` — the JSON key MUST be present (missing key is
   * a parse error); the value MAY be null (dev) or a string (registry). Stock
   * JSON parsing would collapse absent and explicit-null, so the presence
   * check is explicit, mirroring the Rust manual deserializer.
   *
   * @param {Object} obj - The parsed JSON object.
   * @returns {CartridgeJson}
   * @throws {CartridgeJsonError} with kind INVALID_JSON on any schema violation.
   */
  static fromObject(obj) {
    if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) {
      throw new CartridgeJsonError(CartridgeJsonErrorKind.INVALID_JSON, 'cartridge.json must be a JSON object');
    }
    if (!Object.prototype.hasOwnProperty.call(obj, 'registry_url')) {
      throw new CartridgeJsonError(CartridgeJsonErrorKind.INVALID_JSON, 'cartridge.json missing required field: registry_url');
    }
    for (const required of ['name', 'version', 'channel', 'entry', 'installed_at']) {
      if (typeof obj[required] !== 'string') {
        throw new CartridgeJsonError(CartridgeJsonErrorKind.INVALID_JSON, `cartridge.json missing required string field: ${required}`);
      }
    }
    if (obj.channel !== CartridgeChannel.Release && obj.channel !== CartridgeChannel.Nightly) {
      throw new CartridgeJsonError(CartridgeJsonErrorKind.INVALID_JSON, `cartridge.json invalid channel: ${obj.channel}`);
    }
    const reg = obj.registry_url;
    if (reg !== null && typeof reg !== 'string') {
      throw new CartridgeJsonError(CartridgeJsonErrorKind.INVALID_JSON, 'cartridge.json registry_url must be null or a string');
    }
    let installedFrom = null;
    if (obj.installed_from !== undefined && obj.installed_from !== null) {
      if (typeof obj.installed_from !== 'string') {
        throw new CartridgeJsonError(CartridgeJsonErrorKind.INVALID_JSON, 'cartridge.json installed_from must be a string');
      }
      // An unknown spelling is preserved VERBATIM: the provenance vocabulary
      // grows as installers do, and a telemetry hint must never fail the
      // parse and take the cartridge down with it. Only BUNDLE is semantic.
      installedFrom = obj.installed_from;
    }
    return new CartridgeJson({
      name: obj.name,
      version: obj.version,
      channel: obj.channel,
      registryUrl: reg,
      entry: obj.entry,
      installedAt: obj.installed_at,
      installedFrom,
      sourceUrl: typeof obj.source_url === 'string' ? obj.source_url : '',
      packageSha256: typeof obj.package_sha256 === 'string' ? obj.package_sha256 : '',
      packageSize: typeof obj.package_size === 'number' ? obj.package_size : 0,
      fabricManifestVersion: typeof obj.fabric_manifest_version === 'number' ? obj.fabric_manifest_version : 0,
    });
  }

  /**
   * Read and validate a `cartridge.json` from a version directory, enforcing
   * the charter rule against `folder` (the registry folder the host walked
   * through, already opened). Mirrors CartridgeJson::read_from_dir.
   *
   * Validates: file exists and is valid JSON; the declared registry_url is
   * the folder's anchor, or null in dev (else REGISTRY_FOLDER_MISMATCH); the
   * entry point exists, does not escape the version directory, and is
   * executable.
   *
   * @param {string} versionDir - Absolute path to the version directory.
   * @param {RegistryFolder} folder - The registry folder it sits in.
   * @returns {CartridgeJson}
   * @throws {CartridgeJsonError}
   */
  static readFromDir(versionDir, folder) {
    const { fs, path } = nodeModules('reading cartridge.json');
    const jsonPath = path.join(versionDir, 'cartridge.json');

    if (!fs.existsSync(jsonPath)) {
      throw new CartridgeJsonError(CartridgeJsonErrorKind.NOT_FOUND, `cartridge.json not found at ${jsonPath}`);
    }

    let contents;
    try {
      contents = fs.readFileSync(jsonPath, 'utf8');
    } catch (e) {
      throw new CartridgeJsonError(CartridgeJsonErrorKind.READ_FAILED, `failed to read cartridge.json at ${jsonPath}: ${e.message}`);
    }

    let parsed;
    try {
      parsed = JSON.parse(contents);
    } catch (e) {
      throw new CartridgeJsonError(CartridgeJsonErrorKind.INVALID_JSON, `invalid cartridge.json at ${jsonPath}: ${e.message}`);
    }
    const cj = CartridgeJson.fromObject(parsed);

    // The charter rule (places 1 + 2): the cartridge records exactly the
    // anchor its folder's charter states, or no registry in dev. Any other
    // pairing — null in a registry's folder, a URL in dev, or another
    // registry's anchor — is an installer bug or a tampered tree.
    if (cj.registryUrl !== folder.anchor) {
      const holds = folder.anchor === null
        ? 'the cartridges built with no registry'
        : `the registry chartered for ${folder.anchor}`;
      throw new CartridgeJsonError(
        CartridgeJsonErrorKind.REGISTRY_FOLDER_MISMATCH,
        `cartridge.json at ${jsonPath}: registry_url=${JSON.stringify(cj.registryUrl)}, ` +
        `but it sits in the folder '${folder.slug}', which holds ${holds}`
      );
    }

    // Validate entry point exists.
    const entryPath = path.join(versionDir, cj.entry);
    if (!fs.existsSync(entryPath)) {
      throw new CartridgeJsonError(CartridgeJsonErrorKind.ENTRY_POINT_MISSING, `cartridge.json at ${jsonPath}: entry point '${cj.entry}' does not exist`);
    }

    // Validate entry path does not escape version directory.
    let canonicalDir;
    let canonicalEntry;
    try { canonicalDir = fs.realpathSync(versionDir); } catch (_e) { canonicalDir = path.resolve(versionDir); }
    try { canonicalEntry = fs.realpathSync(entryPath); } catch (_e) { canonicalEntry = path.resolve(entryPath); }
    const dirWithSep = canonicalDir.endsWith(path.sep) ? canonicalDir : canonicalDir + path.sep;
    if (canonicalEntry !== canonicalDir && !canonicalEntry.startsWith(dirWithSep)) {
      throw new CartridgeJsonError(CartridgeJsonErrorKind.ENTRY_PATH_ESCAPE, `cartridge.json at ${jsonPath}: entry path '${cj.entry}' escapes version directory`);
    }

    // Validate entry point is executable (unix permission bits).
    if (process.platform !== 'win32') {
      let mode;
      try {
        mode = fs.statSync(entryPath).mode;
      } catch (e) {
        throw new CartridgeJsonError(CartridgeJsonErrorKind.READ_FAILED, `failed to read cartridge.json at ${jsonPath}: ${e.message}`);
      }
      if ((mode & 0o111) === 0) {
        throw new CartridgeJsonError(CartridgeJsonErrorKind.ENTRY_POINT_NOT_EXECUTABLE, `cartridge.json at ${jsonPath}: entry point '${cj.entry}' is not executable`);
      }
    }

    return cj;
  }

  /** True when installed as a dev build (no registry URL). */
  isDevInstall() {
    return this.registryUrl === null || this.registryUrl === undefined;
  }

  /**
   * Resolve the absolute path to the entry point binary.
   * @param {string} versionDir
   * @returns {string}
   */
  resolveEntryPoint(versionDir) {
    const { path } = nodeModules('resolving an entry point');
    return path.join(versionDir, this.entry);
  }
}

/**
 * Compute a deterministic SHA256 hash of a directory tree. Walks all files
 * recursively, sorts them by relative path, then hashes each file's relative
 * path (UTF-8 bytes) followed by its contents — a stable identity hash
 * regardless of filesystem ordering. `cartridge.json` itself is excluded (it
 * holds install-time metadata that varies between installs of identical
 * content). Mirrors capdag::bifaci::cartridge_json::hash_cartridge_directory.
 *
 * @param {string} dir - Absolute path to the directory.
 * @returns {string} Lowercase hex SHA256.
 */
function hashCartridgeDirectory(dir) {
  const { fs, path, crypto } = nodeModules('hashing a cartridge directory');

  const files = [];
  const collect = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        collect(full);
      } else if (entry.isFile() || entry.isSymbolicLink()) {
        let relative = path.relative(dir, full);
        // Normalize to the same separator the Rust to_string_lossy yields on
        // the platform — on POSIX both use '/'. Windows separators differ but
        // the cartridge tree is POSIX in practice; keep relative verbatim.
        if (relative === 'cartridge.json') continue;
        files.push([relative, full]);
      }
    }
  };
  collect(dir);
  files.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

  const hasher = crypto.createHash('sha256');
  for (const [relativePath, fullPath] of files) {
    hasher.update(Buffer.from(relativePath, 'utf8'));
    hasher.update(fs.readFileSync(fullPath));
  }
  return hasher.digest('hex');
}

/**
 * The identity a host accepts cartridges for. A cartridge whose cartridge.json
 * diverges from this on channel, registry URL, registry scheme, or fabric
 * manifest version is surfaced as incompatible — never hosted. Mirrors Rust
 * DiscoveryIdentity.
 */
class DiscoveryIdentity {
  /**
   * @param {Object} opts
   * @param {string} opts.channel - A CartridgeChannel value.
   * @param {string|null} opts.registryUrl - Some(url) for release/nightly
   *   hosts, null for dev hosts.
   * @param {number} opts.fabricManifestVersion
   * @param {number} opts.cartridgeRegistryVersion - The registry regime version
   *   this host speaks; an on-disk PATH level ({slug}/v{N}/{channel}/…), pinned
   *   like the channel so a v1 host never scans a v2 tree.
   */
  constructor({ channel, registryUrl, fabricManifestVersion, cartridgeRegistryVersion }) {
    if (channel !== CartridgeChannel.Release && channel !== CartridgeChannel.Nightly) {
      throw new Error(`DiscoveryIdentity: invalid channel '${channel}'`);
    }
    if (!Number.isInteger(cartridgeRegistryVersion) || cartridgeRegistryVersion < 1) {
      throw new Error(`DiscoveryIdentity: cartridgeRegistryVersion must be an integer >= 1, got '${cartridgeRegistryVersion}'`);
    }
    this.channel = channel;
    this.registryUrl = registryUrl !== undefined ? registryUrl : null;
    this.fabricManifestVersion = fabricManifestVersion;
    this.cartridgeRegistryVersion = cartridgeRegistryVersion;
  }
}

/**
 * A discovered cartridge version directory, classified. Mirrors Rust
 * DiscoveredCartridge — a tagged union with `kind` of `directory` (passed all
 * checks and its HELLO probe succeeded) or `incompatible` (found on disk but
 * failed a check; carries a structured `error`).
 */
class DiscoveredCartridge {
  constructor(kind, fields) {
    this.kind = kind; // 'directory' | 'incompatible'
    Object.assign(this, fields);
  }
  static directory(fields) { return new DiscoveredCartridge('directory', fields); }
  static incompatible(fields) { return new DiscoveredCartridge('incompatible', fields); }
}

/** Current wall-clock time as Unix seconds. A pre-epoch clock returns 0. */
function unixSecondsNow() {
  const s = Math.floor(Date.now() / 1000);
  return s >= 0 ? s : 0;
}

// Default protocol limits / version, mirroring capdag::bifaci::frame.
// Protocol 6: the host tells its cartridges what they may do with a Policy
// frame (15), after the handshake and on every change; version 5's streams
// per declared output are kept.
const BIFACI_PROTOCOL_VERSION = 6;
const BIFACI_DEFAULT_MAX_FRAME = 3670016;
const BIFACI_DEFAULT_MAX_CHUNK = 262144;
const BIFACI_DEFAULT_MAX_REORDER_BUFFER = 64;
const BIFACI_DEFAULT_INITIAL_CREDIT = 32;
const BIFACI_FRAME_TYPE_HELLO = 0;
// Frame CBOR integer keys (capdag::bifaci::frame::keys).
const BIFACI_KEY_VERSION = 0;
const BIFACI_KEY_FRAME_TYPE = 1;
const BIFACI_KEY_ID = 2;
const BIFACI_KEY_SEQ = 3;
const BIFACI_KEY_META = 5;

/**
 * Minimal CBOR encoder covering the value shapes the bifaci HELLO frame uses:
 * unsigned/negative integers, byte strings, text strings, booleans, and maps.
 * Faithful to RFC 8949 major-type encoding so the bytes are wire-compatible
 * with the Rust `ciborium` encoder. Map keys are emitted in the order given.
 *
 * @param {*} value - One of: number (integer), {__bytes: Buffer}, string,
 *   boolean, or {__map: [[key, val], ...]}.
 * @returns {Buffer}
 */
function cborEncode(value) {
  const out = [];
  const pushTypeLen = (major, n) => {
    const mt = major << 5;
    if (n < 24) {
      out.push(mt | n);
    } else if (n < 0x100) {
      out.push(mt | 24, n);
    } else if (n < 0x10000) {
      out.push(mt | 25, (n >> 8) & 0xff, n & 0xff);
    } else if (n < 0x100000000) {
      out.push(mt | 26, (n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff);
    } else {
      // 64-bit: split into high/low 32-bit halves.
      const hi = Math.floor(n / 0x100000000);
      const lo = n >>> 0;
      out.push(mt | 27,
        (hi >>> 24) & 0xff, (hi >>> 16) & 0xff, (hi >>> 8) & 0xff, hi & 0xff,
        (lo >>> 24) & 0xff, (lo >>> 16) & 0xff, (lo >>> 8) & 0xff, lo & 0xff);
    }
  };
  const enc = (v) => {
    if (typeof v === 'number') {
      if (!Number.isInteger(v)) throw new Error('cborEncode: only integers supported');
      if (v >= 0) pushTypeLen(0, v);
      else pushTypeLen(1, -v - 1);
    } else if (typeof v === 'boolean') {
      out.push(v ? 0xf5 : 0xf4);
    } else if (typeof v === 'string') {
      const buf = Buffer.from(v, 'utf8');
      pushTypeLen(3, buf.length);
      for (const b of buf) out.push(b);
    } else if (v && v.__bytes !== undefined) {
      const buf = Buffer.isBuffer(v.__bytes) ? v.__bytes : Buffer.from(v.__bytes);
      pushTypeLen(2, buf.length);
      for (const b of buf) out.push(b);
    } else if (v && v.__map !== undefined) {
      pushTypeLen(5, v.__map.length);
      for (const [k, val] of v.__map) { enc(k); enc(val); }
    } else {
      throw new Error('cborEncode: unsupported value');
    }
  };
  enc(value);
  return Buffer.from(out);
}

/**
 * Minimal CBOR decoder returning a JS view of the value. Integers → number,
 * byte strings → {__bytes: Buffer}, text → string, bool → boolean, maps →
 * Map. Sufficient to parse a bifaci HELLO response frame. Throws on
 * unsupported/truncated input. Returns {value, offset}.
 */
function cborDecodeAt(buf, pos) {
  if (pos >= buf.length) throw new Error('cbor: unexpected end');
  const ib = buf[pos++];
  const major = ib >> 5;
  const minor = ib & 0x1f;
  const readLen = () => {
    if (minor < 24) return minor;
    if (minor === 24) { return buf[pos++]; }
    if (minor === 25) { const n = (buf[pos] << 8) | buf[pos + 1]; pos += 2; return n; }
    if (minor === 26) { const n = (buf[pos] * 0x1000000) + (buf[pos + 1] << 16) + (buf[pos + 2] << 8) + buf[pos + 3]; pos += 4; return n; }
    if (minor === 27) {
      let n = 0;
      for (let i = 0; i < 8; i++) { n = n * 256 + buf[pos++]; }
      return n;
    }
    throw new Error('cbor: bad length encoding');
  };
  switch (major) {
    case 0: { const n = readLen(); return { value: n, offset: pos }; }
    case 1: { const n = readLen(); return { value: -1 - n, offset: pos }; }
    case 2: { const len = readLen(); const b = buf.slice(pos, pos + len); pos += len; return { value: { __bytes: b }, offset: pos }; }
    case 3: { const len = readLen(); const s = buf.slice(pos, pos + len).toString('utf8'); pos += len; return { value: s, offset: pos }; }
    case 5: {
      const len = readLen();
      const m = new Map();
      for (let i = 0; i < len; i++) {
        const k = cborDecodeAt(buf, pos); pos = k.offset;
        const v = cborDecodeAt(buf, pos); pos = v.offset;
        m.set(k.value, v.value);
      }
      return { value: m, offset: pos };
    }
    case 7: {
      if (minor === 20) return { value: false, offset: pos };
      if (minor === 21) return { value: true, offset: pos };
      if (minor === 22) return { value: null, offset: pos };
      throw new Error('cbor: unsupported simple value');
    }
    default:
      throw new Error(`cbor: unsupported major type ${major}`);
  }
}

/**
 * Encode the engine-side HELLO frame as a length-prefixed CBOR frame, exactly
 * as capdag::bifaci::io::write_frame does: a 4-byte big-endian length prefix
 * followed by the CBOR-encoded frame map. Mirrors Frame::hello with default
 * Limits.
 *
 * @returns {Buffer}
 */
function encodeHelloFrame() {
  const meta = {
    __map: [
      ['max_frame', BIFACI_DEFAULT_MAX_FRAME],
      ['max_chunk', BIFACI_DEFAULT_MAX_CHUNK],
      ['max_reorder_buffer', BIFACI_DEFAULT_MAX_REORDER_BUFFER],
      ['initial_credit', BIFACI_DEFAULT_INITIAL_CREDIT],
      ['version', BIFACI_PROTOCOL_VERSION],
    ],
  };
  const frame = {
    __map: [
      [BIFACI_KEY_VERSION, BIFACI_PROTOCOL_VERSION],
      [BIFACI_KEY_FRAME_TYPE, BIFACI_FRAME_TYPE_HELLO],
      [BIFACI_KEY_ID, 0],
      [BIFACI_KEY_SEQ, 0],
      [BIFACI_KEY_META, meta],
    ],
  };
  const body = cborEncode(frame);
  const prefix = Buffer.alloc(4);
  prefix.writeUInt32BE(body.length, 0);
  return Buffer.concat([prefix, body]);
}

/**
 * The environment variable a host starts a cartridge with: the level it
 * listens at, which the cartridge sends its log at as LOG frames
 * (capdag::bifaci::cartridge_log).
 */
const CARTRIDGE_LOG_LEVEL_ENV = 'CAPDAG_CARTRIDGE_LOG';
/** The level a probe starts a cartridge at: one of the variable's words. */
const PROBE_CARTRIDGE_LOG_LEVEL = 'warn';
/** How much of what a probed cartridge writes on stderr is kept: the end of it. */
const PROBE_STDERR_TAIL = 4096;

/**
 * Probe a cartridge binary for its capability surface. Spawns the binary,
 * performs the bifaci HELLO handshake (engine sends first), parses the
 * manifest from the cartridge's HELLO response, then kills the process. A
 * binary that fails to spawn, fails HELLO, or returns an unparseable manifest
 * is an error — the caller surfaces it as HandshakeFailed.
 *
 * Mirrors capdag::cartridge_discovery::probe_cartridge_cap_groups. The handshake
 * is the real length-prefixed CBOR frame exchange (capdag::bifaci::io); a
 * non-bifaci binary closes its pipes without emitting a HELLO frame, so the
 * read of the length-prefixed response hits EOF and the probe fails — exactly
 * as it must.
 *
 * @param {string} entryPath - Absolute path to the entry binary.
 * @returns {Promise<Array<Object>>} The manifest's cap_groups.
 * @throws {Error} when the handshake/probe fails.
 */
function probeCartridgeCapGroups(entryPath) {
  const { spawn } = nodeModules('probing a cartridge').childProcess;
  return new Promise((resolve, reject) => {
    let child;
    try {
      // Its stderr is never this process's: whoever ran it owns that
      // stream. It is drained, and its end quoted if the probe fails.
      child = spawn(entryPath, [], {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, [CARTRIDGE_LOG_LEVEL_ENV]: PROBE_CARTRIDGE_LOG_LEVEL },
      });
    } catch (e) {
      reject(new Error(`Failed to spawn cartridge ${entryPath}: ${e.message}`));
      return;
    }

    let settled = false;
    let closed = false;
    let buf = Buffer.alloc(0);
    let stderrTail = Buffer.alloc(0);
    let timer = null;
    let failure = null;

    child.stderr.on('data', (chunk) => {
      stderrTail = Buffer.concat([stderrTail, chunk]);
      if (stderrTail.length > PROBE_STDERR_TAIL) {
        stderrTail = stderrTail.subarray(stderrTail.length - PROBE_STDERR_TAIL);
      }
    });

    // A failure is reported once the process has ended, with what it wrote
    // on stderr by then.
    const rejectWithStderr = () => {
      const text = stderrTail.toString('utf8');
      if (text.trim() === '') {
        reject(failure);
        return;
      }
      reject(new Error(
        `${failure.message}\n--- cartridge stderr (last ${stderrTail.length} bytes) ---\n${text.trimEnd()}`
      ));
    };

    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      try { child.kill('SIGKILL'); } catch (_e) { /* already gone */ }
      if (!err) {
        resolve(value);
        return;
      }
      failure = err;
      if (closed) rejectWithStderr();
    };

    // A process that could not be started wrote nothing, and may never
    // close: its failure is reported at once.
    child.on('error', (e) => {
      closed = true;
      finish(new Error(`cartridge ${entryPath} spawn error: ${e.message}`));
    });
    child.on('close', () => {
      closed = true;
      if (!settled) {
        finish(new Error(`cartridge ${entryPath} HELLO failed: connection closed before receiving HELLO`));
      } else if (failure) {
        rejectWithStderr();
      }
    });

    // A cartridge that exits or closes its stdin before reading our HELLO
    // surfaces the broken pipe as an ASYNCHRONOUS 'error' event on the pipe
    // (EPIPE), not as a synchronous throw from write(). Without a listener,
    // Node treats that as an unhandled 'error' and aborts the whole host
    // process. Catch it here and route it through finish() so a single
    // misbehaving cartridge fails its own probe instead of killing discovery.
    child.stdin.on('error', (e) => finish(new Error(`cartridge ${entryPath} HELLO failed: ${e.message}`)));

    timer = setTimeout(() => finish(new Error(`cartridge ${entryPath} HELLO failed: timeout`)), 5000);

    // Send our HELLO first (host side).
    try {
      child.stdin.write(encodeHelloFrame());
    } catch (e) {
      finish(new Error(`cartridge ${entryPath} HELLO failed: ${e.message}`));
      return;
    }

    const tryParse = () => {
      if (buf.length < 4) return;
      const len = buf.readUInt32BE(0);
      if (buf.length < 4 + len) return;
      const body = buf.slice(4, 4 + len);
      let decoded;
      try {
        decoded = cborDecodeAt(body, 0).value;
      } catch (e) {
        finish(new Error(`cartridge ${entryPath} HELLO failed: ${e.message}`));
        return;
      }
      if (!(decoded instanceof Map)) {
        finish(new Error(`cartridge ${entryPath} HELLO failed: expected frame map`));
        return;
      }
      const frameType = decoded.get(BIFACI_KEY_FRAME_TYPE);
      if (frameType !== BIFACI_FRAME_TYPE_HELLO) {
        finish(new Error(`cartridge ${entryPath} HELLO failed: expected HELLO, got frame_type ${frameType}`));
        return;
      }
      const version = decoded.get(BIFACI_KEY_VERSION);
      if (version !== BIFACI_PROTOCOL_VERSION) {
        finish(new Error(`cartridge ${entryPath} HELLO failed: protocol version ${version} does not match required version ${BIFACI_PROTOCOL_VERSION}`));
        return;
      }
      const meta = decoded.get(BIFACI_KEY_META);
      if (!(meta instanceof Map)) {
        finish(new Error(`cartridge ${entryPath} HELLO failed: HELLO meta must be a map`));
        return;
      }
      const metaVersion = meta.get('version');
      if (metaVersion !== BIFACI_PROTOCOL_VERSION) {
        finish(new Error(`cartridge ${entryPath} HELLO failed: meta.version ${metaVersion} does not match required version ${BIFACI_PROTOCOL_VERSION}`));
        return;
      }
      // The concurrency-pool state map is MANDATORY on a cartridge HELLO
      // (bifaci pools, protocol v4): JSON bytes under meta key "pools". A
      // missing or malformed map is a protocol violation, never a default.
      const poolsVal = meta.get('pools');
      if (!poolsVal || poolsVal.__bytes === undefined) {
        finish(new Error(`cartridge ${entryPath} HELLO failed: missing required concurrency-pool state map`));
        return;
      }
      try {
        const poolStates = JSON.parse(Buffer.from(poolsVal.__bytes).toString('utf8'));
        if (poolStates === null || typeof poolStates !== 'object' || Array.isArray(poolStates)) {
          throw new Error('pool-state map must be a JSON object');
        }
      } catch (e) {
        finish(new Error(`cartridge ${entryPath} HELLO failed: malformed pool-state map: ${e.message}`));
        return;
      }
      const manifestVal = meta.get('manifest');
      if (!manifestVal || manifestVal.__bytes === undefined) {
        finish(new Error(`cartridge ${entryPath} HELLO failed: Cartridge HELLO missing required manifest`));
        return;
      }
      let capGroups;
      try {
        capGroups = advertisedCapGroups(Buffer.from(manifestVal.__bytes));
      } catch (e) {
        finish(new Error(`cartridge ${entryPath} invalid manifest: ${e.message}`));
        return;
      }
      finish(null, capGroups);
    };

    child.stdout.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      tryParse();
    });
    // Guard the read side too: an error on the child's stdout (e.g. the pipe
    // breaking mid-read) must not become an unhandled 'error' event.
    child.stdout.on('error', (e) => finish(new Error(`cartridge ${entryPath} HELLO failed: ${e.message}`)));
  });
}

/**
 * The newest of a cartridge's installed version directories, by their names,
 * in the order the registry gives versions (compareVersions: dotted numbers
 * compared as numbers, so 1.174.0 is newer than 1.99.0). Every host attaches this one and only this one, so what a
 * roster shows for a cartridge is what a run uses. `null` for none.
 *
 * Mirrors capdag::cartridge_discovery::newest_version_dir.
 *
 * @param {Array<string>} versionDirs
 * @returns {string|null}
 */
function newestVersionDir(versionDirs) {
  const { path } = nodeModules('choosing a cartridge version');
  let newest = null;
  for (const dir of versionDirs) {
    if (newest === null || compareVersions(path.basename(dir), path.basename(newest)) > 0) newest = dir;
  }
  return newest;
}

/**
 * Whether, and how, a cartridge whose cartridge.json reads as `cj` is attached
 * under `terms` ({channel, fabricManifestVersion}). The one rule every host
 * decides by: discovery's roster and a run that attaches the installed
 * cartridge a cap needs both call it. It reads nothing on disk.
 *
 * The answer is `{refusal, bundled}`. `refusal` is why the cartridge is not
 * attached, or `null` when it is. `bundled` is, for a bundled cartridge, what
 * its build's signed bundle manifest records of it; this library verifies no
 * bundle manifest, so it never admits a bundled cartridge and `bundled` is
 * always `null`: the host learns an admitted cartridge's caps by starting it.
 *
 * Mirrors capdag::cartridge_discovery::admission.
 *
 * @param {CartridgeJson} cj
 * @param {{channel: string, fabricManifestVersion: number}} terms
 * @returns {{refusal: {kind: string, message: string}|null, bundled: null}}
 */
function cartridgeAdmission(cj, terms) {
  const refused = (kind, message) => ({ refusal: { kind, message }, bundled: null });
  if (cj.channel !== terms.channel) {
    return refused(
      CartridgeAttachmentErrorKind.MISPLACED,
      `Channel mismatch: cartridge declares '${cj.channel}' but host is pinned to '${terms.channel}'. Release and nightly artefacts must not mix.`
    );
  }

  const bundled = cj.installedFrom === CartridgeInstallSource.BUNDLE;
  if (cj.fabricManifestVersion !== terms.fabricManifestVersion) {
    const ours = terms.fabricManifestVersion;
    // What to do differs by where the cartridge came from, told as every host
    // tells it: `installed_from: bundle` is the one provenance with meaning,
    // and otherwise a registryUrl is a registry install and none a dev
    // cartridge.
    let remedy;
    if (bundled) {
      remedy = 'The build that bundled it is inconsistent: its bundle holds a cartridge for another fabric manifest.';
    } else if (cj.registryUrl !== null && cj.registryUrl !== undefined) {
      remedy = 'Remove it and install it again from its registry.';
    } else {
      remedy = `Rebuild it with MFR_FABRIC_MANIFEST_VERSION=${ours} and install it again.`;
    }
    return refused(
      CartridgeAttachmentErrorKind.FABRIC_MANIFEST_VERSION_MISMATCH,
      `${cj.name} ${cj.version} was installed for fabric manifest ${cj.fabricManifestVersion}, and this host reads fabric manifest ${ours}. ${remedy}`
    );
  }

  // A bundled cartridge. A cartridge marked installed_from=bundle is shipped
  // INSIDE a build and has no upstream registry to verify against: only that
  // build's signed bundle manifest proves it, on every platform. This library
  // verifies no bundle manifest, so nothing here can vouch for it, and it is
  // refused for that rather than hosted unproven.
  if (bundled) {
    return refused(
      CartridgeAttachmentErrorKind.MISPLACED,
      'bundled cartridge integrity check failed: capdag\'s JavaScript library does not verify bundle manifests, so it attaches no cartridge that says it was bundled; a bundled cartridge is attached by the capdag command, the engine or the cartridge host, which verify the bundle it came in'
    );
  }

  return { refusal: null, bundled: null };
}

/**
 * Discover every cartridge under `{cartridgesRoot}/{slug}/{channel}/`. Scans
 * EVERY registry folder present on disk (full parity) — the host's baked
 * `identity.registryUrl` does NOT restrict which folders are scanned; each
 * cartridge is validated in place against the registry folder it sits under,
 * as the charter stored there names it (the charter rule in
 * `CartridgeJson.readFromDir`). The channel folder IS
 * pinned to the host's channel. An empty/absent scan root yields an empty
 * roster; a real IO failure reading an existing root is an error.
 *
 * Mirrors capdag::cartridge_discovery::discover_cartridges.
 *
 * @param {string} cartridgesRoot
 * @param {DiscoveryIdentity} identity
 * @returns {Promise<Array<DiscoveredCartridge>>}
 */
async function discoverCartridges(cartridgesRoot, identity) {
  const { fs, path } = nodeModules('discovering cartridges');
  const discovered = [];

  let rootStat;
  try { rootStat = fs.statSync(cartridgesRoot); } catch (_e) { return discovered; }
  if (!rootStat.isDirectory()) return discovered;

  let slugEntries;
  try {
    slugEntries = fs.readdirSync(cartridgesRoot, { withFileTypes: true });
  } catch (e) {
    throw new Error(`read_dir(${cartridgesRoot}): ${e.message}`);
  }

  for (const slugEntry of slugEntries) {
    const slugDir = path.join(cartridgesRoot, slugEntry.name);
    if (!slugEntry.isDirectory()) {
      // Unmanaged file in cartridges root — only registry-slug / dev
      // directories belong here. Skipped (logged in the reference).
      continue;
    }
    // The folder is what its stored charter names, never what its own name
    // says. A folder whose charter is missing or refused still has its
    // cartridges surfaced — each as misplaced, with the reason — so the
    // operator sees what is there and why none of it runs.
    let folder = null;
    let folderError = null;
    try {
      folder = RegistryFolder.open(slugDir);
    } catch (e) {
      folderError = e;
    }
    // {slug}/v{cartridgeRegistryVersion}/{channel}/… — the registry regime
    // version is a path level pinned to the host's version (like the channel).
    const scanRoot = path.join(slugDir, `v${identity.cartridgeRegistryVersion}`, identity.channel);
    let scanStat;
    try { scanStat = fs.statSync(scanRoot); } catch (_e) { continue; }
    if (!scanStat.isDirectory()) continue;
    await scanChannelRoot(scanRoot, slugDir, folder, folderError, identity, discovered);
  }

  return discovered;
}

/**
 * Scan one `{slug}/{channel}/` root: classify each cartridge name directory's
 * newest version against the host identity and the registry folder it sits
 * under — opened through the charter stored in it, or `folderError` why it
 * could not be. Mirrors capdag::cartridge_discovery::scan_channel_root.
 */
async function scanChannelRoot(scanRoot, slugDir, folder, folderError, identity, discovered) {
  const { fs, path } = nodeModules('discovering cartridges');

  let nameEntries;
  try {
    nameEntries = fs.readdirSync(scanRoot, { withFileTypes: true });
  } catch (e) {
    throw new Error(`read_dir(${scanRoot}): ${e.message}`);
  }

  for (const entry of nameEntries) {
    const nameDir = path.join(scanRoot, entry.name);
    if (!entry.isDirectory()) continue;

    let subEntries;
    try {
      subEntries = fs.readdirSync(nameDir, { withFileTypes: true });
    } catch (_e) {
      continue;
    }

    const versionDirs = [];
    for (const sub of subEntries) {
      if (sub.isDirectory()) versionDirs.push(path.join(nameDir, sub.name));
    }
    if (versionDirs.length === 0) continue;

    const versionDir = newestVersionDir(versionDirs);

    const pathDerivedName = path.basename(nameDir);
    const pathDerivedVersion = path.basename(versionDir);
    const detectedAt = unixSecondsNow();

    // A folder with no charter that reads makes every cartridge in it
    // misplaced, for the charter's reason.
    if (folder === null) {
      discovered.push(DiscoveredCartridge.incompatible({
        version_dir: versionDir,
        id: pathDerivedName,
        channel: identity.channel,
        registry_url: identity.registryUrl,
        version: pathDerivedVersion,
        error: new CartridgeAttachmentError(
          CartridgeAttachmentErrorKind.MISPLACED,
          `the registry folder ${slugDir} has no charter that reads: ${folderError.message}`,
          detectedAt
        ),
      }));
      continue;
    }

    // read_from_dir enforces the charter rule against the folder the cartridge
    // ACTUALLY sits in: its declared registry_url must be the folder's anchor.
    // A folder mismatch is misplaced; an unreadable/garbage cartridge.json is
    // ManifestInvalid. Both surfaced, never hosted.
    let cj;
    try {
      cj = CartridgeJson.readFromDir(versionDir, folder);
    } catch (e) {
      const kind = (e instanceof CartridgeJsonError && e.kind === CartridgeJsonErrorKind.REGISTRY_FOLDER_MISMATCH)
        ? CartridgeAttachmentErrorKind.MISPLACED
        : CartridgeAttachmentErrorKind.MANIFEST_INVALID;
      discovered.push(DiscoveredCartridge.incompatible({
        version_dir: versionDir,
        id: pathDerivedName,
        channel: identity.channel,
        registry_url: identity.registryUrl,
        version: pathDerivedVersion,
        error: new CartridgeAttachmentError(
          kind,
          `cartridge.json failed to load in the registry folder '${folder.slug}': ${e.message}`,
          detectedAt
        ),
      }));
      continue;
    }

    const { refusal: refused } = cartridgeAdmission(cj, {
      channel: identity.channel,
      fabricManifestVersion: identity.fabricManifestVersion,
    });
    if (refused !== null) {
      discovered.push(DiscoveredCartridge.incompatible({
        version_dir: versionDir,
        id: cj.name,
        channel: cj.channel,
        registry_url: cj.registryUrl,
        version: cj.version,
        error: new CartridgeAttachmentError(refused.kind, refused.message, detectedAt),
      }));
      continue;
    }

    const entryPoint = cj.resolveEntryPoint(versionDir);
    try {
      const capGroups = await probeCartridgeCapGroups(entryPoint);
      discovered.push(DiscoveredCartridge.directory({
        entry_point: entryPoint,
        version_dir: versionDir,
        id: cj.name,
        channel: cj.channel,
        registry_url: cj.registryUrl,
        version: cj.version,
        cap_groups: capGroups,
      }));
    } catch (e) {
      discovered.push(DiscoveredCartridge.incompatible({
        version_dir: versionDir,
        id: cj.name,
        channel: cj.channel,
        registry_url: cj.registryUrl,
        version: cj.version,
        error: new CartridgeAttachmentError(
          CartridgeAttachmentErrorKind.HANDSHAKE_FAILED,
          `HELLO handshake / cap discovery probe failed: ${e.message}`,
          detectedAt
        ),
      }));
    }
  }
}

// ============================================================================
// Constants of machine notation.
//
// A constant is a JSON value. Here it is one of
//
//     null, boolean, string, bigint, number, Array, plain object
//
// A number written without a fraction or an exponent is a whole number (a
// `bigint`) while it fits sixty-four bits, signed or unsigned; any other
// number is a float (a `number`). `1` and `1.0` are therefore two different
// constants, as they are in the reference, whose JSON value keeps whole
// numbers and floats apart. JavaScript's own JSON reader cannot say so — it
// reads both as the same number — which is why constants have a reader of
// their own.
// ============================================================================

const WHOLE_MIN = -(2n ** 63n);
const WHOLE_MAX = 2n ** 64n - 1n;

/** Half of a surrogate pair without its other half. */
const HALF_CHARACTER = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

function floatOf(text) {
  const value = Number(text);
  if (!Number.isFinite(value)) {
    throw new Error(`${JSON.stringify(text)} is not a number a constant can hold`);
  }
  return value;
}

function wholeOf(text) {
  const value = BigInt(text);
  if (value === 0n && text.startsWith('-')) {
    // A whole number has no sign to keep at zero: `-0` is the float, as the
    // reference reads it.
    return -0;
  }
  if (value >= WHOLE_MIN && value <= WHOLE_MAX) return value;
  // Beyond sixty-four bits a number is the nearest float.
  return floatOf(text);
}

/**
 * Read one JSON value from its text. Throws on text that is not one JSON
 * value, on a number no float holds, and on a string with an escape for half
 * of a surrogate pair.
 * @param {string} text
 * @returns {null|boolean|string|bigint|number|Array|Object}
 */
function decodeConstant(text) {
  if (typeof text !== 'string') {
    throw new Error('a constant is read from its text');
  }
  let at = 0;
  const fail = what => new Error(`${text} is not a JSON value: ${what} at ${at}`);
  const skip = () => {
    while (at < text.length && ' \t\r\n'.includes(text[at])) at += 1;
  };
  const string = () => {
    const start = at;
    at += 1;
    while (true) {
      if (at >= text.length) throw fail('an unterminated string');
      const c = text[at];
      if (c === '"') break;
      if (c < ' ') throw fail('a control character in a string');
      at += c === '\\' ? 2 : 1;
    }
    at += 1;
    let value;
    try {
      value = JSON.parse(text.slice(start, at));
    } catch (e) {
      throw fail(e.message);
    }
    const half = HALF_CHARACTER.exec(value);
    if (half !== null) {
      throw new Error(
        `the escape \\u${half[0].charCodeAt(0).toString(16).padStart(4, '0')} names half a character`
      );
    }
    return value;
  };
  const value = () => {
    skip();
    if (at >= text.length) throw fail('the end of the text');
    const c = text[at];
    if (c === '"') return string();
    if (c === '{') {
      at += 1;
      const object = {};
      skip();
      if (text[at] === '}') { at += 1; return object; }
      while (true) {
        skip();
        if (text[at] !== '"') throw fail('an object key that is not a string');
        const key = string();
        skip();
        if (text[at] !== ':') throw fail('a key without its value');
        at += 1;
        // Defined as an own property whatever the key says (`__proto__` is a
        // key like any other).
        Object.defineProperty(object, key, { value: value(), enumerable: true, writable: true, configurable: true });
        skip();
        if (text[at] === ',') { at += 1; continue; }
        if (text[at] === '}') { at += 1; return object; }
        throw fail('an object that does not end');
      }
    }
    if (c === '[') {
      at += 1;
      const items = [];
      skip();
      if (text[at] === ']') { at += 1; return items; }
      while (true) {
        items.push(value());
        skip();
        if (text[at] === ',') { at += 1; continue; }
        if (text[at] === ']') { at += 1; return items; }
        throw fail('an array that does not end');
      }
    }
    for (const [word, read] of [['true', true], ['false', false], ['null', null]]) {
      if (text.startsWith(word, at)) { at += word.length; return read; }
    }
    const number = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/.exec(text.slice(at));
    if (number === null) throw fail('what is no value');
    at += number[0].length;
    return /[.eE]/.test(number[0]) ? floatOf(number[0]) : wholeOf(number[0]);
  };
  const read = value();
  skip();
  if (at !== text.length) throw fail('more than one value');
  return read;
}

/**
 * Whether a value is a JSON object as a constant holds one: a plain object,
 * not an array and not an instance of anything else (a Date, a Map).
 */
function isConstantObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * Compare two constants as JSON values: a whole number and a float are never
 * equal, nor a boolean and a number; an object's keys carry no order.
 * @returns {boolean}
 */
function constantsEqual(a, b) {
  if (a === null || b === null) return a === null && b === null;
  if (typeof a !== typeof b) return false;
  // Floats compare as floats: -0.0 and 0.0 are one value.
  if (typeof a === 'number') return a === b;
  if (typeof a !== 'object') return a === b;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length &&
      a.every((item, index) => constantsEqual(item, b[index]));
  }
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length &&
    keys.every(key => Object.prototype.hasOwnProperty.call(b, key) && constantsEqual(a[key], b[key]));
}

/** Order two strings by their code points: the order of their UTF-8 bytes. */
function compareCodePoints(a, b) {
  const left = Array.from(a);
  const right = Array.from(b);
  const shared = Math.min(left.length, right.length);
  for (let i = 0; i < shared; i += 1) {
    const difference = left[i].codePointAt(0) - right[i].codePointAt(0);
    if (difference !== 0) return difference;
  }
  return left.length - right.length;
}

const STRING_ESCAPES = { '"': '\\"', '\\': '\\\\', '\b': '\\b', '\f': '\\f', '\n': '\\n', '\r': '\\r', '\t': '\\t' };

/**
 * A JSON string with exactly the escapes the reference writes: the quote, the
 * backslash and the control characters. Everything else — `<`, `&`, any
 * character outside ASCII — is written as it is.
 */
function stringText(text) {
  let out = '"';
  for (const char of text) {
    const escaped = STRING_ESCAPES[char];
    if (escaped !== undefined) out += escaped;
    else if (char < ' ') out += `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`;
    else out += char;
  }
  return out + '"';
}

/**
 * Write a float as the shortest decimal that reads back as the same float,
 * laid out as the reference lays it out: plain digits with a decimal point
 * while the number has at most sixteen digits before the point and fewer
 * than five zeros after it, an exponent (with its sign, `e+16` and `e-7`)
 * otherwise. A float that is a whole number keeps its `.0`, so it reads back
 * as a float.
 * @param {number} value
 * @returns {string}
 */
function floatText(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`${value} is not a number a constant can hold`);
  }
  if (value === 0) return Object.is(value, -0) ? '-0.0' : '0.0';
  const sign = value < 0 ? '-' : '';
  // `toExponential()` with no digit count is the shortest text that reads
  // back as this float: `d.ddd…e±x`.
  const [mantissa, exponent] = Math.abs(value).toExponential().split('e');
  const digits = mantissa.replace('.', '').replace(/0+$/, '');
  const count = digits.length;
  // The value is 0.DIGITS × 10^point.
  const point = Number(exponent) + 1;
  if (count <= point && point <= 16) return sign + digits + '0'.repeat(point - count) + '.0';
  if (point > 0 && point <= 16) return sign + digits.slice(0, point) + '.' + digits.slice(point);
  if (point > -5 && point <= 0) return sign + '0.' + '0'.repeat(-point) + digits;
  // An exponent carries its sign, `+` included.
  const power = (point > 0 ? '+' : '') + String(point - 1);
  if (count === 1) return sign + digits + 'e' + power;
  return sign + digits.slice(0, 1) + '.' + digits.slice(1) + 'e' + power;
}

/**
 * Write a constant as notation writes it: compact JSON, an object's keys in
 * order, numbers and strings spelled as the reference spells them. The same
 * value has one text in every implementation, so canonical notation is the
 * same text everywhere.
 * @returns {string}
 */
function constantText(value) {
  if (value === null) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'string') return stringText(value);
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'number') return floatText(value);
  if (Array.isArray(value)) return '[' + value.map(constantText).join(',') + ']';
  if (isConstantObject(value)) {
    return '{' + Object.keys(value).sort(compareCodePoints)
      .map(key => stringText(key) + ':' + constantText(value[key])).join(',') + '}';
  }
  throw new TypeError(`${Object.prototype.toString.call(value)} is not a constant of machine notation`);
}

/**
 * A constant as plain JSON: what a host is handed in a render payload or
 * sends as an argument's value. A whole number is a JSON number where a
 * double holds it exactly, and a float otherwise is the float it is.
 * @returns {*} A value `JSON.stringify` writes
 */
function constantToJSON(value) {
  if (typeof value === 'bigint') {
    if (value >= BigInt(Number.MIN_SAFE_INTEGER) && value <= BigInt(Number.MAX_SAFE_INTEGER)) return Number(value);
    throw new Error(`the whole number ${value} is beyond what a JSON number of this runtime holds exactly`);
  }
  if (Array.isArray(value)) return value.map(constantToJSON);
  if (isConstantObject(value)) {
    const out = {};
    for (const key of Object.keys(value)) {
      Object.defineProperty(out, key, { value: constantToJSON(value[key]), enumerable: true, writable: true, configurable: true });
    }
    return out;
  }
  return value;
}

// ============================================================================
// Errors of machine notation.
//
// Notation is read in two phases, each with its own error family: what the
// text alone decides (`MachineSyntaxError`), and what takes the cap
// definitions to decide (`MachineAbstractionError`). `parseMachine` throws one
// or the other.
// ============================================================================

/**
 * What the text alone decides.
 */
class MachineSyntaxError extends Error {
  /**
   * @param {string} code - Error code from MachineSyntaxErrorCodes
   * @param {string} message - Human-readable error message
   * @param {Object|null} [location] - Source location { start: {offset,line,column}, end: {offset,line,column} }
   * @param {Object} [fields] - What the error is about, by name
   */
  constructor(code, message, location, fields = {}) {
    super(message);
    this.name = 'MachineSyntaxError';
    this.code = code;
    this.location = location || null;
    Object.assign(this, fields);
  }
}

const MachineSyntaxErrorCodes = Object.freeze({
  EMPTY: 'Empty',
  INVALID_CAP_URN: 'InvalidCapUrn',
  UNDEFINED_ALIAS: 'UndefinedAlias',
  ALIAS_NOT_A_CAP: 'AliasNotACap',
  DUPLICATE_ALIAS: 'DuplicateAlias',
  INVALID_MEDIA_URN: 'InvalidMediaUrn',
  NO_EDGES: 'NoEdges',
  NODE_ALIAS_COLLISION: 'NodeAliasCollision',
  PARSE_ERROR: 'ParseError',
  MACHINE_REFERENCE_WITHOUT_SOURCE: 'MachineReferenceWithoutSource',
  UNNAMED_CONSTANT: 'UnnamedConstant',
  RESERVED_NODE_NAME: 'ReservedNodeName',
  SEVERAL_UNNAMED_TARGETS: 'SeveralUnnamedTargets',
  INVALID_POLICY: 'InvalidPolicy',
});

const syntaxError = Object.freeze({
  empty: () => new MachineSyntaxError(MachineSyntaxErrorCodes.EMPTY, 'machine notation is empty'),
  invalidCapUrn: (alias, details, location) => new MachineSyntaxError(
    MachineSyntaxErrorCodes.INVALID_CAP_URN,
    `invalid cap URN in header '${alias}': ${details}`, location, { alias, details }),
  undefinedAlias: (alias, location) => new MachineSyntaxError(
    MachineSyntaxErrorCodes.UNDEFINED_ALIAS,
    `wiring references undefined alias '${alias}' (not a local header and not a registered cap alias)`,
    location, { alias }),
  aliasNotACap: (alias, target, location) => new MachineSyntaxError(
    MachineSyntaxErrorCodes.ALIAS_NOT_A_CAP,
    `alias '${alias}' in cap position resolves to a media URN ('${target}'), but a cap is required there`,
    location, { alias, target }),
  duplicateAlias: (alias, firstPosition, location) => new MachineSyntaxError(
    MachineSyntaxErrorCodes.DUPLICATE_ALIAS,
    `duplicate alias '${alias}' (first defined at statement ${firstPosition})`,
    location, { alias, firstPosition }),
  invalidMediaUrn: (alias, details, location) => new MachineSyntaxError(
    MachineSyntaxErrorCodes.INVALID_MEDIA_URN,
    `invalid media URN in cap '${alias}': ${details}`, location, { alias, details }),
  noEdges: location => new MachineSyntaxError(
    MachineSyntaxErrorCodes.NO_EDGES,
    'machine has headers but no wirings — define at least one edge', location),
  nodeAliasCollision: (name, alias, location) => new MachineSyntaxError(
    MachineSyntaxErrorCodes.NODE_ALIAS_COLLISION,
    `node name '${name}' collides with cap alias '${alias}'`, location, { nodeName: name, alias }),
  parse: (details, location) => new MachineSyntaxError(
    MachineSyntaxErrorCodes.PARSE_ERROR, `parse error: ${details}`, location, { details }),
  machineReferenceWithoutSource: (alias, reference, location) => new MachineSyntaxError(
    MachineSyntaxErrorCodes.MACHINE_REFERENCE_WITHOUT_SOURCE,
    `machine header '${alias}' refers to "${reference}", and no machine source was given to resolve it`,
    location, { alias, reference }),
  unnamedConstant: (constant, position, location) => new MachineSyntaxError(
    MachineSyntaxErrorCodes.UNNAMED_CONSTANT,
    `constant ${constant} in statement ${position} names no arg — write it as name=${constant}`,
    location, { constant, position }),
  reservedNodeName: (name, position, location) => new MachineSyntaxError(
    MachineSyntaxErrorCodes.RESERVED_NODE_NAME,
    `'${name}' in statement ${position} is a constant, not a node name`,
    location, { nodeName: name, position }),
  severalUnnamedTargets: (position, targets, location) => new MachineSyntaxError(
    MachineSyntaxErrorCodes.SEVERAL_UNNAMED_TARGETS,
    `statement ${position} has several unnamed targets (${targets.join(', ')}) — only the main output is taken without a name`,
    location, { position, targets: [...targets] }),
  invalidPolicy: (step, position, details, location) => new MachineSyntaxError(
    MachineSyntaxErrorCodes.INVALID_POLICY,
    `invalid policy on step '${step}' in statement ${position}: ${details}`,
    location, { step, position, details }),
});

/**
 * What takes the cap definitions to decide.
 */
class MachineAbstractionError extends Error {
  /**
   * @param {string} code - Error code from MachineAbstractionErrorCodes
   * @param {string} message - Human-readable error message
   * @param {Object} [fields] - What the error is about, by name
   */
  constructor(code, message, fields = {}) {
    super(message);
    this.name = 'MachineAbstractionError';
    this.code = code;
    Object.assign(this, fields);
  }
}

const MachineAbstractionErrorCodes = Object.freeze({
  NO_CAPABILITY_STEPS: 'NoCapabilitySteps',
  UNKNOWN_CAP: 'UnknownCap',
  /**
   * A definition the machine needs is in the registry and could not be had
   * from it: its fetch was refused or got no answer, or it is not fetched
   * yet. `error` is the registry's account. Never raised for a definition the
   * registry does not hold.
   */
  DEFINITION_UNAVAILABLE: 'DefinitionUnavailable',
  UNMATCHED_SOURCE_IN_CAP_ARGS: 'UnmatchedSourceInCapArgs',
  AMBIGUOUS_MACHINE_NOTATION: 'AmbiguousMachineNotation',
  CYCLIC_MACHINE_STRAND: 'CyclicMachineStrand',
  CAP_DOES_NOT_DECLARE_INPUT: 'CapDoesNotDeclareInput',
  /** What a cap gives for what it is sent could not be worked out. */
  RUNTIME_MEDIA_INFERENCE: 'RuntimeMediaInference',
  UNKNOWN_ARG_NAME: 'UnknownArgName',
  UNKNOWN_OUTPUT_NAME: 'UnknownOutputName',
  SOURCE_DOES_NOT_CONFORM_TO_ARG: 'SourceDoesNotConformToArg',
  CONSTANT_FAILS_VALIDATION: 'ConstantFailsValidation',
  ARG_BOUND_TWICE: 'ArgBoundTwice',
  MAIN_INPUT_UNBOUND: 'MainInputUnbound',
  OUTPUT_TAKEN_TWICE: 'OutputTakenTwice',
  NO_MAIN_OUTPUT: 'NoMainOutput',
  RETRY_ON_STREAMING_STEP: 'RetryOnStreamingStep',
  UNTYPED_MACHINE_INPUT: 'UntypedMachineInput',
  UNKNOWN_MACHINE_REFERENCE: 'UnknownMachineReference',
  CYCLIC_MACHINE_REFERENCE: 'CyclicMachineReference',
  INVALID_INCLUDED_MACHINE: 'InvalidIncludedMachine',
  POLICY_ON_MACHINE: 'PolicyOnMachine',
  UNKNOWN_MACHINE_INPUT: 'UnknownMachineInput',
  UNKNOWN_MACHINE_OUTPUT: 'UnknownMachineOutput',
  MACHINE_INPUT_BINDING: 'MachineInputBinding',
  MACHINE_OUTPUT_TAKEN_TWICE: 'MachineOutputTakenTwice',
  UNNAMED_MACHINE_TARGET: 'UnnamedMachineTarget',
  UNTYPED_MACHINE_MEMBER: 'UntypedMachineMember',
  UNMATCHED_MACHINE_MEMBER: 'UnmatchedMachineMember',
  AMBIGUOUS_MACHINE_MEMBERS: 'AmbiguousMachineMembers',
  SOURCE_DOES_NOT_CONFORM_TO_MACHINE_INPUT: 'SourceDoesNotConformToMachineInput',
  NODE_MEDIA_CONFLICT: 'NodeMediaConflict',
  UNCACHED_MEDIA_DEF: 'UncachedMediaDef',
  UNCACHED_CAP: 'UncachedCap',
});

/**
 * A member of a wiring whose arg the types alone do not decide.
 */
class UndecidedMember {
  /**
   * @param {string} node - The node, as the notation named it. Empty where no
   *   notation is at hand: the member is then known by its type alone.
   * @param {string} sourceUrn - The media URN the member holds.
   * @param {string[]} couldBe - The args — or, for a machine in step position,
   *   the inputs — it could go to, by name, in the order the definition
   *   declares them.
   */
  constructor(node, sourceUrn, couldBe) {
    this.node = node;
    this.sourceUrn = sourceUrn;
    this.couldBe = [...couldBe];
  }

  toString() {
    const who = this.node
      ? `'${this.node}' (${this.sourceUrn})`
      : `a member of type '${this.sourceUrn}'`;
    return `${who} could be ${this.couldBe.join(' or ')}`;
  }
}

const undecidedList = members => members.map(member => member.toString()).join('; ');
const inStrand = (code, strandIndex, message, fields) => new MachineAbstractionError(
  code, `strand ${strandIndex}: ${message}`, { strandIndex, ...fields });
const atStatement = (code, position, message, fields) => new MachineAbstractionError(
  code, `statement ${position}: ${message}`, { position, ...fields });
const AE = MachineAbstractionErrorCodes;

/**
 * `lookup(urn)`, a synchronous lookup of a definition: the definition;
 * `absent()`, thrown, when the definitions hold none; and DEFINITION_UNAVAILABLE
 * carrying the registry's account when the registry could not give it.
 */
function lookupDefinition(lookup, urn, absent) {
  let found;
  try {
    found = lookup(urn);
  } catch (error) {
    if (error instanceof FabricRegistryError) throw abstractionError.definitionUnavailable(urn, error);
    throw error;
  }
  if (found === null || found === undefined) throw absent();
  return found;
}

const abstractionError = Object.freeze({
  noCapabilitySteps: () => new MachineAbstractionError(
    AE.NO_CAPABILITY_STEPS, 'strand or wiring set contains no capability steps'),
  unknownCap: capUrn => new MachineAbstractionError(
    AE.UNKNOWN_CAP, `cap URN '${capUrn}' is not in the cap registry cache`, { capUrn }),
  definitionUnavailable: (urn, error) => new MachineAbstractionError(
    AE.DEFINITION_UNAVAILABLE,
    `the definition of '${urn}' could not be had from the registry: ${error.message}`, { urn, error }),
  unmatchedSourceInCapArgs: (strandIndex, capUrn, sourceUrn) => new MachineAbstractionError(
    AE.UNMATCHED_SOURCE_IN_CAP_ARGS,
    `in strand ${strandIndex}, cap '${capUrn}': source URN '${sourceUrn}' does not conform to any of the cap's input arguments`,
    { strandIndex, capUrn, sourceUrn }),
  ambiguousMachineNotation: (strandIndex, capUrn, members) => new MachineAbstractionError(
    AE.AMBIGUOUS_MACHINE_NOTATION,
    `in strand ${strandIndex}, cap '${capUrn}': the types do not say which arg these members are for — name them: ${undecidedList(members)}`,
    { strandIndex, capUrn, members: [...members] }),
  cyclicMachineStrand: strandIndex => new MachineAbstractionError(
    AE.CYCLIC_MACHINE_STRAND, `strand ${strandIndex}: resolved data-flow graph contains a cycle`, { strandIndex }),
  capDoesNotDeclareInput: (strandIndex, capUrn) => new MachineAbstractionError(
    AE.CAP_DOES_NOT_DECLARE_INPUT,
    `strand ${strandIndex}: cap '${capUrn}' does not declare its input (no argument declares a stdin source whose URN is its in=)`,
    { strandIndex, capUrn }),
  runtimeMediaInference: (strandIndex, capUrn, runtimeInput, reason) => new MachineAbstractionError(
    AE.RUNTIME_MEDIA_INFERENCE,
    `strand ${strandIndex}: cap '${capUrn}' cannot be applied to runtime input '${runtimeInput}': ${reason}`,
    { strandIndex, capUrn, runtimeInput, reason }),
  unknownArgName: (strandIndex, capUrn, name, declared) => inStrand(
    AE.UNKNOWN_ARG_NAME, strandIndex,
    `cap '${capUrn}' declares no arg named '${name}' (it declares: ${declared.join(', ')})`,
    { capUrn, argName: name, declared: [...declared] }),
  unknownOutputName: (strandIndex, capUrn, name, declared) => inStrand(
    AE.UNKNOWN_OUTPUT_NAME, strandIndex,
    `cap '${capUrn}' declares no output named '${name}' (it declares: ${declared.join(', ')})`,
    { capUrn, outputName: name, declared: [...declared] }),
  sourceDoesNotConformToArg: (strandIndex, capUrn, name, accepts, sourceUrn) => inStrand(
    AE.SOURCE_DOES_NOT_CONFORM_TO_ARG, strandIndex,
    `cap '${capUrn}' arg '${name}' accepts '${accepts}', and its source is '${sourceUrn}'`,
    { capUrn, argName: name, accepts, sourceUrn }),
  constantFailsValidation: (strandIndex, capUrn, name, constant, reason) => inStrand(
    AE.CONSTANT_FAILS_VALIDATION, strandIndex,
    `cap '${capUrn}' arg '${name}' refuses the constant ${constant}: ${reason}`,
    { capUrn, argName: name, constant, reason }),
  argBoundTwice: (strandIndex, capUrn, name, count) => inStrand(
    AE.ARG_BOUND_TWICE, strandIndex,
    `cap '${capUrn}' arg '${name}' takes one value and is named by ${count} members`,
    { capUrn, argName: name, count }),
  mainInputUnbound: (strandIndex, capUrn, mainInput) => inStrand(
    AE.MAIN_INPUT_UNBOUND, strandIndex,
    `cap '${capUrn}' takes an input ('${mainInput}') and no member of the wiring is bound to it`,
    { capUrn, mainInput }),
  outputTakenTwice: (strandIndex, capUrn, output) => inStrand(
    AE.OUTPUT_TAKEN_TWICE, strandIndex,
    `cap '${capUrn}' output '${output}' is taken twice in one wiring`, { capUrn, output }),
  noMainOutput: (strandIndex, capUrn) => inStrand(
    AE.NO_MAIN_OUTPUT, strandIndex,
    `cap '${capUrn}' has no main output to take (its out= is media:void)`, { capUrn }),
  retryOnStreamingStep: (strandIndex, capUrn, retry, streamingOutput) => inStrand(
    AE.RETRY_ON_STREAMING_STEP, strandIndex,
    `cap '${capUrn}' is given retry=${retry}, and its output '${streamingOutput}' is streaming — a retried step's outputs are held until an attempt succeeds, and a streaming output cannot be held`,
    { capUrn, retry, streamingOutput }),
  untypedMachineInput: (position, capUrn, members) => atStatement(
    AE.UNTYPED_MACHINE_INPUT, position,
    `cap '${capUrn}' is given unnamed machine inputs whose arg nothing decides (${members.join(', ')}) — name them`,
    { capUrn, members: [...members] }),
  unknownMachineReference: (alias, reference, details) => new MachineAbstractionError(
    AE.UNKNOWN_MACHINE_REFERENCE,
    `machine header '${alias}' refers to "${reference}", which does not resolve: ${details}`,
    { alias, reference, details }),
  cyclicMachineReference: chain => new MachineAbstractionError(
    AE.CYCLIC_MACHINE_REFERENCE, `a machine includes itself: ${chain.join(' -> ')}`, { chain: [...chain] }),
  invalidIncludedMachine: (alias, reference, cause) => new MachineAbstractionError(
    AE.INVALID_INCLUDED_MACHINE,
    `machine '${alias}' ("${reference}") is not a valid machine: ${cause.message}`,
    { alias, reference, cause }),
  policyOnMachine: (position, alias) => atStatement(
    AE.POLICY_ON_MACHINE, position,
    `'${alias}' is a machine, and a policy is written on it — write it on the steps inside`, { alias }),
  unknownMachineInput: (position, alias, name, declared) => atStatement(
    AE.UNKNOWN_MACHINE_INPUT, position,
    `machine '${alias}' has no input named '${name}' (its inputs: ${declared.join(', ')})`,
    { alias, inputName: name, declared: [...declared] }),
  unknownMachineOutput: (position, alias, name, declared) => atStatement(
    AE.UNKNOWN_MACHINE_OUTPUT, position,
    `machine '${alias}' has no output named '${name}' (its outputs: ${declared.join(', ')})`,
    { alias, outputName: name, declared: [...declared] }),
  machineInputBinding: (position, alias, inputName, count) => atStatement(
    AE.MACHINE_INPUT_BINDING, position,
    `input '${inputName}' of machine '${alias}' is given ${count} members — every input of a machine takes exactly one`,
    { alias, inputName, count }),
  machineOutputTakenTwice: (position, alias, output) => atStatement(
    AE.MACHINE_OUTPUT_TAKEN_TWICE, position,
    `output '${output}' of machine '${alias}' is taken twice in one wiring`, { alias, output }),
  unnamedMachineTarget: (position, alias, left) => atStatement(
    AE.UNNAMED_MACHINE_TARGET, position,
    `an unnamed target of machine '${alias}' has ${left.length} output(s) left to take (${left.join(', ')}) — name it`,
    { alias, left: [...left] }),
  untypedMachineMember: (position, alias, members) => atStatement(
    AE.UNTYPED_MACHINE_MEMBER, position,
    `machine '${alias}' is given unnamed members that have no type to be matched by (${members.join(', ')}) — name them`,
    { alias, members: [...members] }),
  unmatchedMachineMember: (position, alias, sourceUrn) => atStatement(
    AE.UNMATCHED_MACHINE_MEMBER, position,
    `a member of type '${sourceUrn}' fits no input left of machine '${alias}'`, { alias, sourceUrn }),
  ambiguousMachineMembers: (position, alias, members) => atStatement(
    AE.AMBIGUOUS_MACHINE_MEMBERS, position,
    `the types do not say which input of machine '${alias}' these members are for — name them: ${undecidedList(members)}`,
    { alias, members: [...members] }),
  sourceDoesNotConformToMachineInput: (position, alias, name, accepts, sourceUrn) => atStatement(
    AE.SOURCE_DOES_NOT_CONFORM_TO_MACHINE_INPUT, position,
    `input '${name}' of machine '${alias}' holds '${accepts}', and its source is '${sourceUrn}'`,
    { alias, inputName: name, accepts, sourceUrn }),
  uncachedMediaDef: mediaUrn => new MachineAbstractionError(
    AE.UNCACHED_MEDIA_DEF,
    `media URN '${mediaUrn}' has no cached spec — cannot emit a display title for render payload`, { mediaUrn }),
  uncachedCap: capUrn => new MachineAbstractionError(
    AE.UNCACHED_CAP,
    `cap URN '${capUrn}' has no cached definition — cannot emit a display title for render payload`, { capUrn }),
  nodeMediaConflict: (node, first, second) => new MachineAbstractionError(
    AE.NODE_MEDIA_CONFLICT,
    `node '${node}' is given media URNs neither of which is inside the other: '${first}' and '${second}'`,
    { node, first, second }),
});

// ============================================================================
// The syntax of machine notation: one walk of the parse tree into statements
// whose every part knows where it stands in the text.
//
// Nothing here knows a cap definition: a name is a name, a node is a node, and
// whether either exists is the resolver's question. What IS decided here is
// everything the text alone decides (capdag/docs/09-machine-notation.md
// §Statement kinds):
//
// - a constant is always named (UnnamedConstant);
// - `true`, `false` and `null` are constants, never node names
//   (ReservedNodeName);
// - at most one target of a wiring is unnamed (SeveralUnnamedTargets);
// - a step policy holds known keys, once each, with values from the table
//   (InvalidPolicy).
// ============================================================================

const SYNTAX_CAP_HEADER = 'cap_header';
const SYNTAX_MACHINE_HEADER = 'machine_header';
const SYNTAX_WIRING = 'wiring';

/** The words the notation reads as constants. A node may not bear one. */
const RESERVED_NODE_NAMES = Object.freeze(['true', 'false', 'null']);

function syntaxNode(name, position, location) {
  if (RESERVED_NODE_NAMES.includes(name)) {
    throw syntaxError.reservedNodeName(name, position, location);
  }
  return name;
}

function syntaxConstant(text, location) {
  // The grammar's `constant` is JSON's value grammar: this is where its text
  // is read as the value it writes, and what the grammar cannot say — a
  // number no float holds, an escape that names half a character — is
  // refused.
  try {
    return decodeConstant(text.trim());
  } catch (error) {
    throw syntaxError.parse(`${text.trim()} is not a JSON value: ${error.message}`, location);
  }
}

function syntaxPolicy(entries, step, position, location) {
  let retry = 0;
  let onError = ON_ERROR_FAIL;
  const seen = new Set();
  for (const entry of entries) {
    if (seen.has(entry.key)) {
      throw syntaxError.invalidPolicy(step, position, `'${entry.key}' is given twice`, location);
    }
    if (entry.key === 'retry') {
      // A count of further attempts: a whole number, not negative.
      const whole = entry.isNumber && /^[0-9]+$/.test(entry.value);
      if (!whole || BigInt(entry.value) > BigInt(MAX_RETRY)) {
        throw syntaxError.invalidPolicy(step, position,
          `retry takes a whole number of further attempts, not '${entry.value}'`, location);
      }
      retry = Number(entry.value);
    } else if (entry.key === 'on_error') {
      if (entry.value !== 'absent') {
        throw syntaxError.invalidPolicy(step, position, `on_error takes 'absent', not '${entry.value}'`, location);
      }
      onError = ON_ERROR_ABSENT;
    } else {
      throw syntaxError.invalidPolicy(step, position,
        `unknown key '${entry.key}' (a policy takes retry and on_error)`, location);
    }
    seen.add(entry.key);
  }
  return new StepPolicy(retry, onError);
}

function syntaxWiring(stmt, position) {
  const sources = stmt.sources.map(member => {
    if (member.constantText !== undefined) {
      if (member.name === null) {
        // A constant has no type of its own to be matched by: it says which
        // arg it is for, or it is not a member.
        throw syntaxError.unnamedConstant(member.constantText.trim(), position, member.location);
      }
      return {
        name: member.name,
        nameLocation: member.nameLocation,
        isConstant: true,
        node: null,
        constant: syntaxConstant(member.constantText, member.valueLocation),
        location: member.location,
        valueLocation: member.valueLocation,
      };
    }
    return {
      name: member.name,
      nameLocation: member.nameLocation,
      isConstant: false,
      node: syntaxNode(member.node, position, member.valueLocation),
      constant: undefined,
      location: member.location,
      valueLocation: member.valueLocation,
    };
  });
  const policy = syntaxPolicy(stmt.policy, stmt.step, position, stmt.policyLocation);
  const targets = stmt.targets.map(target => ({
    name: target.name,
    nameLocation: target.nameLocation,
    node: syntaxNode(target.node, position, target.valueLocation),
    location: target.location,
    valueLocation: target.valueLocation,
  }));
  // The unnamed target is the main output, and a step has one.
  const unnamed = targets.filter(target => target.name === null).map(target => target.node);
  if (unnamed.length > 1) {
    throw syntaxError.severalUnnamedTargets(position, unnamed, stmt.targetsLocation);
  }
  return {
    sources,
    sourcesLocation: stmt.sourcesLocation,
    step: stmt.step,
    stepLocation: stmt.stepLocation,
    policy,
    policyLocation: stmt.policyLocation,
    arrowLocations: stmt.arrowLocations,
    targets,
    targetsLocation: stmt.targetsLocation,
  };
}

/**
 * Where the code unit `offset` of `text` stands: its offset, and its line and
 * column, both counted from 1, the column in characters. `\r\n`, `\n` and
 * `\r` each end a line.
 */
function textPlace(text, offset) {
  const before = text.slice(0, offset);
  const lineStart = Math.max(before.lastIndexOf('\n'), before.lastIndexOf('\r')) + 1;
  const breaks = (before.match(/\r\n|\n|\r/g) || []).length;
  return { offset, line: breaks + 1, column: Array.from(before.slice(lineStart)).length + 1 };
}

/**
 * What is wrong with the quoted values of a text the grammar refused, having
 * given up at the code unit `position`, or null when nothing is: the details
 * of the refusal and the location of the quote that opened the value.
 *
 * Every quote in machine notation opens a quoted value, a JSON string or a cap
 * URN's quoted value, which ends at the next quote no backslash escapes. A
 * value still open where the text ends is never closed, and no reading of the
 * text can close it, so it is named wherever the grammar gave up. A closed one
 * the grammar gave up in holds what a JSON string cannot: a raw control
 * character, a line break the likeliest. The grammar's own error says only
 * which token it expected where it gave up, so a refusal says this instead.
 */
function quotedFault(text, position) {
  let opened = null;
  let escaped = false;
  for (let offset = 0; offset < text.length; offset++) {
    const c = text[offset];
    if (opened === null) {
      if (c === '"') opened = offset;
    } else if (escaped) {
      escaped = false;
    } else if (c === '\\') {
      escaped = true;
    } else if (c === '"') {
      if (opened <= position && position <= offset) return controlFault(text, opened, offset);
      opened = null;
    }
  }
  if (opened === null) return null;
  const quote = quoteLocation(text, opened);
  return { details: `the quote opened at line ${quote.start.line}, column ${quote.start.column} is not closed`, location: quote };
}

/**
 * What the quoted value from the quote at `opened` to the one at `closed`
 * holds that a quoted value writes as an escape, or null when it holds none.
 */
function controlFault(text, opened, closed) {
  const held = Array.from(text.slice(opened + 1, closed)).find(c => c.codePointAt(0) < 0x20);
  if (held === undefined) return null;
  const code = held.codePointAt(0);
  const [what, escape] = held === '\n' || held === '\r' ? ['a line break', '\\n']
    : held === '\t' ? ['a tab', '\\t']
    : [`the control character U+${code.toString(16).toUpperCase().padStart(4, '0')}`, `\\u${code.toString(16).padStart(4, '0')}`];
  const quote = quoteLocation(text, opened);
  return {
    details: `the quoted value opened at line ${quote.start.line}, column ${quote.start.column} holds ${what}, which a quoted value writes as ${escape}`,
    location: quote,
  };
}

/** The location of the quote at `offset` of `text`. */
function quoteLocation(text, offset) {
  const start = textPlace(text, offset);
  return { start, end: { offset: offset + 1, line: start.line, column: start.column + 1 } };
}

/**
 * Read `input` into its statements, in the order written.
 *
 * Throws a MachineSyntaxError on text the grammar does not accept
 * (ParseError) and on the rules the text alone decides. An input with no
 * statement at all is not an error here: what an empty program means is the
 * caller's question.
 *
 * @param {string} input
 * @returns {Object[]} The statements: `{ kind, position, location, ... }` —
 *   a cap header carries `alias` and `capUrn`, a machine header `alias` and
 *   `reference` (unescaped), a wiring `wiring`; every part has its location.
 */
function parseSyntax(input) {
  let tree;
  try {
    tree = machineParser.parse(input);
  } catch (error) {
    if (!(error instanceof machineParser.SyntaxError)) throw error;
    const fault = quotedFault(input, error.location.start.offset);
    if (fault !== null) throw syntaxError.parse(fault.details, fault.location);
    throw syntaxError.parse(error.message, error.location);
  }
  return tree.map((stmt, position) => {
    if (stmt.type === 'header') {
      return {
        kind: SYNTAX_CAP_HEADER, position, location: stmt.location,
        alias: stmt.alias, aliasLocation: stmt.aliasLocation,
        capUrn: stmt.capUrn, capUrnLocation: stmt.capUrnLocation,
      };
    }
    if (stmt.type === 'machine_header') {
      const text = stmt.referenceText.trim();
      let reference;
      try {
        reference = decodeConstant(text);
      } catch (_) {
        reference = null;
      }
      if (typeof reference !== 'string') {
        throw syntaxError.parse(`${text} is not a JSON string`, stmt.referenceLocation);
      }
      return {
        kind: SYNTAX_MACHINE_HEADER, position, location: stmt.location,
        alias: stmt.alias, aliasLocation: stmt.aliasLocation,
        reference, referenceLocation: stmt.referenceLocation,
      };
    }
    if (stmt.type === 'wiring') {
      return { kind: SYNTAX_WIRING, position, location: stmt.location, wiring: syntaxWiring(stmt, position) };
    }
    throw new Error(`a statement is a header or a wiring, not ${stmt.type}`);
  });
}

// ============================================================================
// The machine: strands of resolved steps over numbered data positions.
//
//     Machine
//      └── strands: MachineStrand[]             ordered, declaration order matters
//           ├── nodes: MediaUrn[]               data positions in this strand
//           ├── edges: MachineEdge[]            canonical-order resolved cap steps
//           │    ├── assignment: EdgeAssignmentBinding[]
//           │    │    └── (capArgMediaUrn, argName, source: a node or a constant)
//           │    ├── outputs: EdgeOutput[]
//           │    │    └── (outputMediaUrn, outputName, node)
//           │    └── policy, includedAs, isLoop, tokenId
//           ├── inputAnchorIds: NodeId[]        root nodes (no producer)
//           └── outputAnchorIds: NodeId[]       leaf nodes (no consumer)
//
// Equivalence: Machine.isEquivalent is strict and positional — the same
// number of strands, and strands[i].isEquivalent(other.strands[i]) for every
// i. MachineStrand.isEquivalent walks both strands in canonical edge order,
// building a node bijection on the fly. The edges decide which node is which;
// names never do.
// ============================================================================

/**
 * What a step does when it fails (capdag/docs/09-machine-notation.md §Step
 * policy). The default — no policy written — is to fail the run at once.
 */
class StepPolicy {
  /**
   * @param {number} [retry=0] - Further attempts after a failure whose class is retryable
   * @param {string} [onError='fail'] - What a failure that stands does: 'fail' or 'absent'
   */
  constructor(retry = 0, onError = ON_ERROR_FAIL) {
    if (!Number.isInteger(retry) || retry < 0 || retry > MAX_RETRY) {
      throw new Error(`retry is a whole number of further attempts, not ${JSON.stringify(retry)}`);
    }
    if (onError !== ON_ERROR_FAIL && onError !== ON_ERROR_ABSENT) {
      throw new Error(`unknown on_error: ${JSON.stringify(onError)}`);
    }
    this.retry = retry;
    this.onError = onError;
    Object.freeze(this);
  }

  /** Whether this is the policy of a step that wrote none. */
  isDefault() {
    return this.retry === 0 && this.onError === ON_ERROR_FAIL;
  }

  /** Whether two policies make a step behave the same. */
  equals(other) {
    return other instanceof StepPolicy && this.retry === other.retry && this.onError === other.onError;
  }

  /**
   * The policy as notation writes it after a step alias: `{retry=3}`,
   * `{on_error=absent}`, both in that order, or nothing for the default.
   */
  toNotation() {
    const entries = [];
    if (this.retry > 0) entries.push(`retry=${this.retry}`);
    if (this.onError === ON_ERROR_ABSENT) entries.push('on_error=absent');
    return entries.length === 0 ? '' : `{${entries.join(', ')}}`;
  }

  /** The policy as a plan carries it: both fields, always. */
  toJSON() {
    return { retry: this.retry, on_error: this.onError };
  }
}

/** The run fails. The default. */
const ON_ERROR_FAIL = 'fail';
/** The step's outputs are absent and the run goes on. */
const ON_ERROR_ABSENT = 'absent';
/** The largest count of further attempts a policy holds. */
const MAX_RETRY = 0xFFFFFFFF;

/**
 * Whether `value` is a constant of machine notation — a JSON value, whole
 * numbers within sixty-four bits, floats finite — refusing it if not.
 */
function checkedConstant(value) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return value;
  if (typeof value === 'bigint') {
    if (value < WHOLE_MIN || value > WHOLE_MAX) {
      throw new Error(`${value} is not a whole number a constant can hold`);
    }
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`${value} is not a number a constant can hold`);
    return value;
  }
  if (Array.isArray(value)) return value.map(checkedConstant);
  if (isConstantObject(value)) {
    const checked = {};
    for (const key of Object.keys(value)) {
      Object.defineProperty(checked, key, { value: checkedConstant(value[key]), enumerable: true, writable: true, configurable: true });
    }
    return checked;
  }
  throw new Error(`${Object.prototype.toString.call(value)} is not a JSON value`);
}

/**
 * What feeds one cap argument of a step: a data position of the strand, or a
 * constant written in the machine (any JSON value). A constant is part of the
 * binding, not a node — nothing else can consume it.
 */
class BindingSource {
  constructor(isConstant, node, constant) {
    this.isConstant = isConstant;
    this.node = node;
    this.constant = constant;
    Object.freeze(this);
  }

  /** A binding source that is a node of the strand. */
  static ofNode(node) {
    if (!Number.isInteger(node) || node < 0) throw new Error(`a node is a position of the strand, not ${node}`);
    return new BindingSource(false, node, undefined);
  }

  /**
   * A binding source that is a constant: any JSON value. Whole numbers
   * (bigint) and floats (number) are kept apart as notation keeps them.
   */
  static ofConstant(value) {
    return new BindingSource(true, undefined, checkedConstant(value));
  }

  toString() {
    return this.isConstant ? constantText(this.constant) : `#${this.node}`;
  }
}

/**
 * One slot in a resolved MachineEdge's source-to-cap-arg assignment: which
 * cap argument (identified by its media URN) is fed by what.
 */
class EdgeAssignmentBinding {
  /**
   * @param {MediaUrn} capArgMediaUrn - Slot identity per the cap definition
   * @param {string} argName - The arg's name in the cap definition: the label
   *   notation writes the binding under. It is NOT identity — the media URN
   *   is, and equivalence never reads this.
   * @param {BindingSource} source
   */
  constructor(capArgMediaUrn, argName, source) {
    this.capArgMediaUrn = capArgMediaUrn;
    this.argName = argName;
    this.source = source;
  }

  /** The node feeding the arg, or null when a constant does. */
  node() {
    return this.source.isConstant ? null : this.source.node;
  }
}

/**
 * One output of a step that its wiring takes, and the node it goes to.
 */
class EdgeOutput {
  /**
   * @param {MediaUrn} outputMediaUrn - The output's identity per the cap definition
   * @param {string} outputName - Its name in the definition: a label, never compared
   * @param {number} node
   */
  constructor(outputMediaUrn, outputName, node) {
    this.outputMediaUrn = outputMediaUrn;
    this.outputName = outputName;
    this.node = node;
  }
}

/** A fresh identity for a step. */
function mintStepToken() {
  return globalThis.crypto.randomUUID();
}

/**
 * One resolved cap step inside a MachineStrand. The assignment is sorted by
 * the args' media URNs and the outputs by theirs, for canonical comparison.
 */
class MachineEdge {
  /**
   * @param {CapUrn} capUrn
   * @param {EdgeAssignmentBinding[]} assignment
   * @param {EdgeOutput[]} outputs - The outputs the wiring takes. An output the
   *   cap declares and no entry names is discarded; an empty list is a sink.
   * @param {string} tokenId - Stable identity of the step: what a run reports
   *   it under. Equivalence ignores it.
   * @param {Object} [options]
   * @param {StepPolicy} [options.policy] - What the step does when it fails
   * @param {string[]} [options.includedAs] - The machine steps this step was
   *   included through, outermost first, each as `alias#use`. A label:
   *   equivalence never reads it, and canonical notation does not write it.
   * @param {boolean} [options.isLoop] - Whether the step runs once per item
   */
  constructor(capUrn, assignment, outputs, tokenId, options = {}) {
    this.capUrn = capUrn;
    this.assignment = assignment;
    this.outputs = outputs;
    this.tokenId = tokenId;
    this.policy = options.policy || new StepPolicy();
    this.includedAs = [...(options.includedAs || [])];
    this.isLoop = options.isLoop === true;
  }

  /**
   * The node the step's MAIN output goes to: the taken output whose URN is
   * the cap URN's `out=`. Null when the wiring does not take it.
   */
  mainTarget() {
    const out = this.capUrn.outMediaUrn();
    const main = this.outputs.find(output => output.outputMediaUrn.isEquivalent(out));
    return main ? main.node : null;
  }

  /** Every node this step produces. */
  outputNodes() {
    return this.outputs.map(output => output.node);
  }

  /** Every node this step consumes. A constant is not a node. */
  sourceNodes() {
    return this.assignment.filter(binding => !binding.source.isConstant).map(binding => binding.source.node);
  }

  toString() {
    const assignments = this.assignment.map(b => `${b.capArgMediaUrn}<-${b.source}`).join(', ');
    const outputs = this.outputs.map(o => `${o.outputMediaUrn}->#${o.node}`).join(', ');
    // Debug-only marker for a per-item map edge: not notation syntax.
    const loopPrefix = this.isLoop ? 'map ' : '';
    return `${loopPrefix}${this.capUrn}${this.policy.toNotation()} (${assignments}) -> (${outputs})`;
  }
}

/**
 * Maps the nodes of one strand to the nodes of another during an equivalence
 * walk. Each bind records a new pair or confirms one already made; a node of
 * either strand paired with two nodes of the other is refused, and a refused
 * pairing leaves no trace.
 */
class NodeBijection {
  constructor(selfLength, otherLength) {
    this._selfToOther = new Array(selfLength).fill(null);
    this._otherToSelf = new Array(otherLength).fill(null);
  }

  bind(selfId, otherId) {
    const existingOther = this._selfToOther[selfId];
    if (existingOther !== null && existingOther !== otherId) return false;
    const existingSelf = this._otherToSelf[otherId];
    if (existingSelf !== null && existingSelf !== selfId) return false;
    this._selfToOther[selfId] = otherId;
    this._otherToSelf[otherId] = selfId;
    return true;
  }
}

/**
 * One connected component of resolved cap edges with explicit anchor
 * commitments: every edge shares at least one node (transitively) with every
 * other. Built once by the resolver; immutable after.
 */
class MachineStrand {
  /**
   * @param {MediaUrn[]} nodes
   * @param {MachineEdge[]} edges
   * @param {number[]} inputAnchorIds
   * @param {number[]} outputAnchorIds
   * @param {boolean[]} nodeIsSequence
   */
  constructor(nodes, edges, inputAnchorIds, outputAnchorIds, nodeIsSequence) {
    if (nodes.length !== nodeIsSequence.length) {
      throw new Error('every node of a strand has a cardinality');
    }
    this._nodes = nodes;
    this._edges = edges;
    this._inputAnchorIds = inputAnchorIds;
    this._outputAnchorIds = outputAnchorIds;
    this._nodeIsSequence = nodeIsSequence;
  }

  /**
   * Whether node `id` holds a sequence, as its producer's output declares (a
   * node nothing produces is a single value here). A sequence bound to an arg
   * that takes a single value is what makes a step run once per item.
   */
  nodeIsSequence(id) {
    return this._nodeIsSequence[id];
  }

  /** All distinct data positions in this strand, indexed by node id. */
  nodes() {
    return this._nodes;
  }

  /** The cap-step edges in canonical topological order. */
  edges() {
    return this._edges;
  }

  /** The strand's input anchors (roots: not produced by any edge). */
  inputAnchorIds() {
    return this._inputAnchorIds;
  }

  /** The strand's output anchors (leaves: not consumed by any edge). */
  outputAnchorIds() {
    return this._outputAnchorIds;
  }

  /** A node's media URN. Fails hard if `id` is out of range. */
  nodeUrn(id) {
    if (!Number.isInteger(id) || id < 0 || id >= this._nodes.length) {
      throw new Error(`node ${id} is not a node of this strand (it has ${this._nodes.length})`);
    }
    return this._nodes[id];
  }

  inputAnchors() {
    return this._inputAnchorIds.map(id => this._nodes[id]);
  }

  outputAnchors() {
    return this._outputAnchorIds.map(id => this._nodes[id]);
  }

  /**
   * Strict equivalence with another strand. Walks both strands in canonical
   * edge order, building a bijection between node ids on the fly. Any edge
   * mismatch (cap URN, policy, assignment, outputs, or isLoop) fails the
   * comparison, and so does an inconsistent bijection or two paired nodes that
   * hold different types.
   */
  isEquivalent(other) {
    if (this._edges.length !== other._edges.length) return false;
    const nodeMap = new NodeBijection(this._nodes.length, other._nodes.length);
    // The two nodes must hold equivalent URNs, whatever the bijection says:
    // nodes that stand for each other carry one type.
    const bind = (selfId, otherId) =>
      this._nodes[selfId].isEquivalent(other._nodes[otherId]) && nodeMap.bind(selfId, otherId);

    // The edges decide which node is which: every node is a source or an
    // output of some edge, and an edge says what each of its nodes is FOR.
    // Two inputs of one type are told apart by that and by nothing else.
    for (let index = 0; index < this._edges.length; index += 1) {
      const selfEdge = this._edges[index];
      const otherEdge = other._edges[index];
      if (selfEdge.isLoop !== otherEdge.isLoop) return false;
      if (!selfEdge.policy.equals(otherEdge.policy)) return false;
      if (!selfEdge.capUrn.isEquivalent(otherEdge.capUrn)) return false;
      if (selfEdge.assignment.length !== otherEdge.assignment.length) return false;
      if (selfEdge.outputs.length !== otherEdge.outputs.length) return false;
      // The assignment is sorted by the args' media URNs: positional
      // comparison is canonical.
      for (let b = 0; b < selfEdge.assignment.length; b += 1) {
        const selfBinding = selfEdge.assignment[b];
        const otherBinding = otherEdge.assignment[b];
        if (!selfBinding.capArgMediaUrn.isEquivalent(otherBinding.capArgMediaUrn)) return false;
        if (selfBinding.source.isConstant !== otherBinding.source.isConstant) return false;
        if (selfBinding.source.isConstant) {
          // Two machines that give an arg different constants behave differently.
          if (!constantsEqual(selfBinding.source.constant, otherBinding.source.constant)) return false;
        } else if (!bind(selfBinding.source.node, otherBinding.source.node)) {
          return false;
        }
      }
      // Sorted by output media URN, like the assignment.
      for (let o = 0; o < selfEdge.outputs.length; o += 1) {
        if (!selfEdge.outputs[o].outputMediaUrn.isEquivalent(otherEdge.outputs[o].outputMediaUrn)) return false;
        if (!bind(selfEdge.outputs[o].node, otherEdge.outputs[o].node)) return false;
      }
    }
    // Every node of a strand is a source or an output of one of its edges, so
    // the walk has paired every node of each strand with one of the other.
    return true;
  }

  toString() {
    return `MachineStrand(${this._nodes.length} nodes, ${this._edges.length} edges, ` +
      `inputs=[${this._inputAnchorIds}], outputs=[${this._outputAnchorIds}])`;
  }
}

/**
 * An ordered collection of resolved strands. Strand declaration order
 * matters: isEquivalent compares strand by strand, positionally.
 */
class Machine {
  /**
   * @param {MachineStrand[]} strands
   */
  constructor(strands) {
    this._strands = strands;
  }

  /** All resolved strands in declaration order. */
  strands() {
    return this._strands;
  }

  strandCount() {
    return this._strands.length;
  }

  isEmpty() {
    return this._strands.length === 0;
  }

  /**
   * Strict, positional equivalence: the same number of strands, and
   * strands[i].isEquivalent(other.strands[i]) for every i.
   */
  isEquivalent(other) {
    if (this._strands.length !== other._strands.length) return false;
    return this._strands.every((strand, index) => strand.isEquivalent(other._strands[index]));
  }

  toString() {
    return this.toMachineNotation();
  }
}

// ============================================================================
// Which steps of a machine run once per item, and inside which map.
//
// Notation never writes iteration: it follows from cardinality (docs 09
// §Iteration). This is the one place that rule is computed. The resolver asks
// it which steps map. Notation has no run, so its inputs are single values; a
// caller that knows a run says which inputs it binds a sequence to.
//
// Every node lives in a scope: the machine itself, or a map. A node in a map
// has one value per run of that map. Seen from outside the map it is the
// sequence of those values in item order — and when the map is itself inside
// another, seen from outside both it is one flat sequence.
//
// A map is what it iterates: the sequences it zips, in the scope it is opened
// in. Two steps that map over the same sequences in the same scope run in the
// same map, so what each produces for an item can be given to a third step for
// that item.
//
// A step is first placed in the deepest scope its members ask for, when those
// scopes lie on one line of nesting; when they do not, in the scope that
// encloses them all. What a member asks for:
// - bound to an arg that takes one value: the scope the node lives in;
// - a sequence bound to an arg that takes a sequence: the scope it lives in —
//   the step is given that sequence whole;
// - a single value bound to an arg that takes a sequence: the scope that
//   encloses the node's map — the step folds what the map collected.
//
// From its placement, each member bound to an arg that takes one value is one
// of: a single value there (given as it is); the sequence a map the placement
// is inside iterates (given as that map's item — the step joins the map); a
// sequence that lives in the placement, or was collected into it (mapped: the
// step runs in the map over it, opened inside the placement; several mapped
// members are zipped); or a sequence from outside that no enclosing map
// iterates — mapping it here would run every item of it for every item of the
// enclosing map, a cross product nobody wrote, so the step is placed further
// out instead, where that sequence lives.
// ============================================================================

/** The machine itself: what is not inside any map. */
const SCOPE_ROOT = 0;

/** The steps a machine cannot place because they wait on one another. */
class CyclicSteps extends Error {
  constructor(steps) {
    super(`steps [${steps.join(', ')}] wait on one another`);
    this.name = 'CyclicSteps';
    this.steps = [...steps];
  }
}

/** Where a step runs. */
class StepPlacement {
  constructor(placedIn, map = null, mapped = []) {
    /** The scope the step is placed in: where it is given its members. */
    this.placedIn = placedIn;
    /** The map the step runs in, when it maps: opened inside its placement. */
    this.map = map;
    /** The members the step maps over, zipped, in the order the step lists them. */
    this.mapped = mapped;
  }

  /** Whether the step maps. */
  get maps() {
    return this.map !== null;
  }

  /** The scope the step's invocations run in, and its outputs live in. */
  scope() {
    return this.map !== null ? this.map : this.placedIn;
  }
}

/** The scopes of a machine and the place of every step and node in them. */
class IterationStructure {
  constructor() {
    this._scopes = [{ parent: SCOPE_ROOT, sources: [], mappers: [] }];
    this._steps = [];
    this._nodeScope = new Map();
    this._nodeIsSequence = new Map();
  }

  _allPlaced(members) {
    return members.every(member => this._nodeScope.has(member.node));
  }

  _place(index, step) {
    // What each member asks for.
    const asked = step.members.map(member => {
      const scope = this._nodeScope.get(member.node);
      if (member.argIsSequence && !this._nodeIsSequence.get(member.node)) {
        return this._scopes[scope].parent;
      }
      return scope;
    });
    let deepest = SCOPE_ROOT;
    asked.forEach((scope, position) => {
      // Two different scopes of one depth are not on one line of nesting,
      // and then the deepest is not where the step is placed.
      if (position === 0 || this.depth(scope) > this.depth(deepest)) deepest = scope;
    });
    let placedIn = deepest;
    if (!asked.every(scope => this.encloses(scope, deepest))) {
      placedIn = asked.slice(1).reduce((common, scope) => this.commonScope(common, scope), asked[0]);
    }

    // What each member bound to an arg that takes one value is from there. A
    // sequence from outside that no enclosing map iterates moves the
    // placement out to where it lives, and the members are read again.
    let mapped;
    for (;;) {
      mapped = [];
      let moved = false;
      for (const member of step.members) {
        if (member.argIsSequence) continue;
        const livesIn = this._nodeScope.get(member.node);
        if (this.encloses(livesIn, placedIn)) {
          if (!this._nodeIsSequence.get(member.node)) continue; // one value here
          if (livesIn !== placedIn) {
            if (this._iteratedBetween(member.node, placedIn, livesIn)) continue; // the item of a map the step is inside
            placedIn = livesIn;
            moved = true;
            break;
          }
          // A sequence that lives here: mapped.
        }
        // Otherwise the node lives in a map the placement is not inside, and
        // the placement encloses that map: the node is seen here as what the
        // map collected — a sequence, mapped.
        if (!mapped.includes(member.node)) mapped.push(member.node);
      }
      if (!moved) break;
    }

    const placement = new StepPlacement(placedIn, null, mapped);
    if (mapped.length === 0) return placement;
    const sources = [...mapped].sort((a, b) => a - b);
    let found = this._scopes.findIndex(scope =>
      // The machine itself zips nothing, so it is never the map sought.
      scope !== this._scopes[SCOPE_ROOT] && scope.parent === placedIn &&
      scope.sources.length === sources.length && scope.sources.every((node, i) => node === sources[i])
    );
    if (found < 0) {
      this._scopes.push({ parent: placedIn, sources, mappers: [] });
      found = this._scopes.length - 1;
    }
    this._scopes[found].mappers.push(index);
    placement.map = found;
    return placement;
  }

  /** Whether a map from `inner` outward, short of `outer`, iterates `node`. */
  _iteratedBetween(node, inner, outer) {
    for (let at = inner; at !== outer; at = this._scopes[at].parent) {
      if (this._scopes[at].sources.includes(node)) return true;
    }
    return false;
  }

  /** Where each step runs, in the order the steps were given. */
  steps() {
    return this._steps;
  }

  /** How many scopes there are, the machine included. */
  scopeCount() {
    return this._scopes.length;
  }

  /** The scope that encloses `scope`. The machine encloses itself. */
  parent(scope) {
    return this._scopes[scope].parent;
  }

  /** The sequences map `scope` zips, in a fixed order; none for the machine. */
  sources(scope) {
    return [...this._scopes[scope].sources];
  }

  /** The first step that maps in `scope`: the one the map is opened by. */
  openedBy(scope) {
    const mappers = this._scopes[scope].mappers;
    return mappers.length > 0 ? mappers[0] : null;
  }

  /**
   * The map that gives a step running in `fromScope` the ITEM of `node`: the
   * innermost map at or around `fromScope` that iterates it. Null when no map
   * the step is inside iterates the node: the step is given it whole.
   */
  itemMap(node, fromScope) {
    for (let at = fromScope; at !== SCOPE_ROOT; at = this._scopes[at].parent) {
      if (this._scopes[at].sources.includes(node)) return at;
    }
    return null;
  }

  /** The scope a node lives in. */
  nodeScope(node) {
    return this._nodeScope.get(node);
  }

  /** How many maps enclose `scope`, itself included. */
  depth(scope) {
    let depth = 0;
    for (let at = scope; at !== SCOPE_ROOT; at = this._scopes[at].parent) depth += 1;
    return depth;
  }

  /** Whether `outer` is `inner` or encloses it. */
  encloses(outer, inner) {
    for (let at = inner; ; at = this._scopes[at].parent) {
      if (at === outer) return true;
      if (at === SCOPE_ROOT) return false;
    }
  }

  /** The deepest scope that encloses both. */
  commonScope(a, b) {
    let at = a;
    while (!this.encloses(at, b)) at = this._scopes[at].parent;
    return at;
  }

  /**
   * Whether `node` is a sequence as a step placed in `fromScope` is given it:
   * what it is in its own scope when that scope encloses `fromScope`, and the
   * collected sequence otherwise.
   */
  isSequenceFrom(node, fromScope) {
    if (this.encloses(this._nodeScope.get(node), fromScope)) return this._nodeIsSequence.get(node);
    return true;
  }
}

/**
 * Place every step. Each step is `{ members: [{node, argIsSequence}],
 * outputs: [{node, isSequence}] }`; a constant is not a member — it is one
 * value wherever the step runs. `inputIsSequence(node)` says, for a node no
 * step produces, whether it holds a sequence. Throws CyclicSteps naming the
 * steps that wait on one another.
 * @returns {IterationStructure}
 */
function iterationOf(steps, inputIsSequence) {
  const produced = new Set(steps.flatMap(step => step.outputs.map(output => output.node)));
  const structure = new IterationStructure();
  // An input of the machine lives in the machine.
  for (const step of steps) {
    for (const member of step.members) {
      if (!produced.has(member.node)) {
        structure._nodeScope.set(member.node, SCOPE_ROOT);
        structure._nodeIsSequence.set(member.node, inputIsSequence(member.node));
      }
    }
  }
  // A step is placed once every node it is given has a place. The order steps
  // are placed in does not change where any of them lands: a placement reads
  // only its members, and a map is found by what it iterates.
  const placements = new Array(steps.length).fill(null);
  let remaining = steps.length;
  while (remaining > 0) {
    const before = remaining;
    steps.forEach((step, index) => {
      if (placements[index] !== null || !structure._allPlaced(step.members)) return;
      const placement = structure._place(index, step);
      for (const output of step.outputs) {
        structure._nodeScope.set(output.node, placement.scope());
        structure._nodeIsSequence.set(output.node, output.isSequence);
      }
      placements[index] = placement;
      remaining -= 1;
    });
    if (remaining === before) {
      throw new CyclicSteps(placements.map((placement, i) => (placement === null ? i : -1)).filter(i => i >= 0));
    }
  }
  structure._steps = placements;
  for (const scope of structure._scopes) scope.mappers.sort((a, b) => a - b);
  return structure;
}

// ============================================================================
// URN order, and what a constant is held to.
// ============================================================================

function compareStrings(a, b) {
  return compareCodePoints(a, b);
}

/**
 * The order media URNs are sorted by: the tagged URN's order, by its parts
 * (tagged-urn's `compare`) — NOT the order of the canonical text, which
 * differs wherever one key is the beginning of another (`file` and
 * `file-path`). Everything canonical that sorts by URN sorts by this.
 * @param {MediaUrn} a
 * @param {MediaUrn} b
 * @returns {number}
 */
function compareMediaUrns(a, b) {
  return a._urn.compare(b._urn);
}

const EFFECT_ORDER = Object.freeze({ declared: 0, none: 1, patch: 2, '?': 3 });

/**
 * The order cap URNs are sorted by: `in=` and `out=` as media URNs, then the
 * effect (declared, none, patch, unspecified), then the remaining tags in the
 * tagged URN's order.
 * @param {CapUrn} a
 * @param {CapUrn} b
 * @returns {number}
 */
function compareCapUrns(a, b) {
  const byIn = compareMediaUrns(a.inMediaUrn(), b.inMediaUrn());
  if (byIn !== 0) return byIn;
  const byOut = compareMediaUrns(a.outMediaUrn(), b.outMediaUrn());
  if (byOut !== 0) return byOut;
  const byEffect = EFFECT_ORDER[a.getEffect()] - EFFECT_ORDER[b.getEffect()];
  if (byEffect !== 0) return byEffect;
  return a._capTags.compare(b._capTags);
}

function numberText(value) {
  return Number.isInteger(value) ? String(value) : String(value);
}

/**
 * The first rule of a media definition's `validation` that `value` breaks,
 * described, or null when it breaks none. Throws when a rule itself cannot be
 * applied (a pattern that is not a regular expression): a defect in the media
 * definition, not in the value.
 *
 * A rule applies to the values it is about and passes the rest: `min` and
 * `max` to numbers, the length rules to strings and arrays, `pattern` and
 * `allowed_values` to strings. A `signature` holds a string by its UTF-8
 * bytes, and no other value bears one. A string's length is its UTF-8 bytes,
 * as every implementation measures it.
 * @param {Object} validation - { min, max, min_length, max_length, pattern, allowed_values, signature }
 * @param {*} value - A constant, or a value given an argument or a cap's output
 * @returns {string|null}
 */
function validationViolation(validation, value) {
  const has = key => validation[key] !== undefined && validation[key] !== null;
  if (typeof value === 'number' || typeof value === 'bigint') {
    const number = Number(value);
    if (has('min') && number < validation.min) return `minimum value ${numberText(validation.min)}`;
    if (has('max') && number > validation.max) return `maximum value ${numberText(validation.max)}`;
  }
  let length = null;
  let kind = '';
  if (typeof value === 'string') length = new TextEncoder().encode(value).length;
  else if (Array.isArray(value)) { length = value.length; kind = 'array '; }
  if (length !== null) {
    if (has('min_length') && length < validation.min_length) return `minimum ${kind}length ${validation.min_length}`;
    if (has('max_length') && length > validation.max_length) return `maximum ${kind}length ${validation.max_length}`;
  }
  if (has('pattern') && typeof value === 'string') {
    let compiled;
    try {
      compiled = new RegExp(validation.pattern, 'u');
    } catch (error) {
      throw new Error(`Invalid regex pattern '${validation.pattern}': ${error.message}`);
    }
    if (!compiled.test(value)) return `pattern '${validation.pattern}'`;
  }
  if (has('allowed_values') && typeof value === 'string') {
    if (!validation.allowed_values.includes(value)) {
      return `allowed values: [${validation.allowed_values.map(each => JSON.stringify(each)).join(', ')}]`;
    }
  }
  if (has('signature')) {
    const signature = validation.signature;
    const defect = signatureDefect(signature);
    if (defect !== null) throw new Error(defect);
    if (typeof value !== 'string' || !signatureHeldBy(signature, new TextEncoder().encode(value))) {
      const stride = signatureStride(signature);
      return stride === null
        ? `signature '${signature.hex}' at ${signature.offset}`
        : `signature '${signature.hex}' at ${signature.offset} every ${stride}`;
    }
  }
  return null;
}

// ============================================================================
// JSON Schema: a media definition's schema, read as Draft-07.
//
// A media definition's `schema` is a JSON Schema of Draft-07, the draft the
// fabric's schemas name and the one the reference reads a schema by when it
// names none. It is compiled before any value is held to it, as the reference
// compiles one: a schema is compiled when it is a value of the Draft-07
// meta-schema, names no draft other than Draft-07, and every `$ref` in it
// names a schema it holds. A value is then held to every keyword of the
// draft. Of the formats Draft-07 names, date, time, date-time, email,
// hostname, ipv4, ipv6, uri, uri-reference, uri-template, json-pointer,
// relative-json-pointer and regex are asserted; idn-email, idn-hostname, iri
// and iri-reference are not, as the draft lets them not be. The validator
// also asserts duration, url, uuid and json-pointer-uri-fragment, which
// Draft-07 does not name, and passes every other format.
// ============================================================================

/** The URI Draft-07 is named by, in a schema's `$schema`. */
const DRAFT_07 = 'http://json-schema.org/draft-07/schema#';

/**
 * The Draft-07 meta-schema, as json-schema.org publishes it under
 * http://json-schema.org/draft-07/schema: the schema of every schema of the
 * draft.
 */
const DRAFT_07_META_SCHEMA = {
  "$schema": "http://json-schema.org/draft-07/schema#",
  "$id": "http://json-schema.org/draft-07/schema#",
  "title": "Core schema meta-schema",
  "definitions": {
    "schemaArray": {
      "type": "array",
      "minItems": 1,
      "items": {
        "$ref": "#"
      }
    },
    "nonNegativeInteger": {
      "type": "integer",
      "minimum": 0
    },
    "nonNegativeIntegerDefault0": {
      "allOf": [
        {
          "$ref": "#/definitions/nonNegativeInteger"
        },
        {
          "default": 0
        }
      ]
    },
    "simpleTypes": {
      "enum": [
        "array",
        "boolean",
        "integer",
        "null",
        "number",
        "object",
        "string"
      ]
    },
    "stringArray": {
      "type": "array",
      "items": {
        "type": "string"
      },
      "uniqueItems": true,
      "default": []
    }
  },
  "type": [
    "object",
    "boolean"
  ],
  "properties": {
    "$id": {
      "type": "string",
      "format": "uri-reference"
    },
    "$schema": {
      "type": "string",
      "format": "uri"
    },
    "$ref": {
      "type": "string",
      "format": "uri-reference"
    },
    "$comment": {
      "type": "string"
    },
    "title": {
      "type": "string"
    },
    "description": {
      "type": "string"
    },
    "default": true,
    "readOnly": {
      "type": "boolean",
      "default": false
    },
    "writeOnly": {
      "type": "boolean",
      "default": false
    },
    "examples": {
      "type": "array",
      "items": true
    },
    "multipleOf": {
      "type": "number",
      "exclusiveMinimum": 0
    },
    "maximum": {
      "type": "number"
    },
    "exclusiveMaximum": {
      "type": "number"
    },
    "minimum": {
      "type": "number"
    },
    "exclusiveMinimum": {
      "type": "number"
    },
    "maxLength": {
      "$ref": "#/definitions/nonNegativeInteger"
    },
    "minLength": {
      "$ref": "#/definitions/nonNegativeIntegerDefault0"
    },
    "pattern": {
      "type": "string",
      "format": "regex"
    },
    "additionalItems": {
      "$ref": "#"
    },
    "items": {
      "anyOf": [
        {
          "$ref": "#"
        },
        {
          "$ref": "#/definitions/schemaArray"
        }
      ],
      "default": true
    },
    "maxItems": {
      "$ref": "#/definitions/nonNegativeInteger"
    },
    "minItems": {
      "$ref": "#/definitions/nonNegativeIntegerDefault0"
    },
    "uniqueItems": {
      "type": "boolean",
      "default": false
    },
    "contains": {
      "$ref": "#"
    },
    "maxProperties": {
      "$ref": "#/definitions/nonNegativeInteger"
    },
    "minProperties": {
      "$ref": "#/definitions/nonNegativeIntegerDefault0"
    },
    "required": {
      "$ref": "#/definitions/stringArray"
    },
    "additionalProperties": {
      "$ref": "#"
    },
    "definitions": {
      "type": "object",
      "additionalProperties": {
        "$ref": "#"
      },
      "default": {}
    },
    "properties": {
      "type": "object",
      "additionalProperties": {
        "$ref": "#"
      },
      "default": {}
    },
    "patternProperties": {
      "type": "object",
      "additionalProperties": {
        "$ref": "#"
      },
      "propertyNames": {
        "format": "regex"
      },
      "default": {}
    },
    "dependencies": {
      "type": "object",
      "additionalProperties": {
        "anyOf": [
          {
            "$ref": "#"
          },
          {
            "$ref": "#/definitions/stringArray"
          }
        ]
      }
    },
    "propertyNames": {
      "$ref": "#"
    },
    "const": true,
    "enum": {
      "type": "array",
      "items": true
    },
    "type": {
      "anyOf": [
        {
          "$ref": "#/definitions/simpleTypes"
        },
        {
          "type": "array",
          "items": {
            "$ref": "#/definitions/simpleTypes"
          },
          "minItems": 1,
          "uniqueItems": true
        }
      ]
    },
    "format": {
      "type": "string"
    },
    "contentMediaType": {
      "type": "string"
    },
    "contentEncoding": {
      "type": "string"
    },
    "if": {
      "$ref": "#"
    },
    "then": {
      "$ref": "#"
    },
    "else": {
      "$ref": "#"
    },
    "allOf": {
      "$ref": "#/definitions/schemaArray"
    },
    "anyOf": {
      "$ref": "#/definitions/schemaArray"
    },
    "oneOf": {
      "$ref": "#/definitions/schemaArray"
    },
    "not": {
      "$ref": "#"
    }
  },
  "default": true
};

const DRAFT_07_META_VALIDATOR = new Validator(DRAFT_07_META_SCHEMA, '7', false);

/**
 * What the validator reports, each error as the instance location (a JSON
 * Pointer, empty for the whole value) and what is wrong there. The report a
 * `$ref` makes that the schema it names was broken is left out: the errors
 * that schema reports follow it.
 * @param {Array<{keyword: string, instanceLocation: string, error: string}>} errors
 * @returns {string[]}
 */
function schemaErrorTexts(errors) {
  return errors
    .filter(error => error.keyword !== '$ref' && error.keyword !== '$recursiveRef')
    .map(error => {
      if (!error.instanceLocation.startsWith('#')) {
        throw new Error(`the schema validator named the location '${error.instanceLocation}', which is no fragment of the value`);
      }
      return `${decodeURI(error.instanceLocation.slice(1))}: ${error.error}`;
    });
}

/**
 * A value as the schema validator reads it: the same JSON value, each object
 * without a prototype, so that a property is the value's own and never one
 * every object inherits (an object without "constructor" lacks it). A whole
 * number of a constant (a bigint) is the JSON number it is.
 * @param {*} value - A constant, or a value given an argument or a cap's output
 * @returns {*}
 * @throws {Error} When a whole number is beyond what a JSON number of this
 *   runtime holds exactly
 * @throws {TypeError} When the value is no JSON value
 */
function schemaInstance(value) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError(`${value} is no JSON value, so no schema can be held to it`);
    return value;
  }
  if (typeof value === 'bigint') return constantToJSON(value);
  if (Array.isArray(value)) return value.map(schemaInstance);
  if (isConstantObject(value)) {
    const own = Object.create(null);
    for (const key of Object.keys(value)) {
      Object.defineProperty(own, key, { value: schemaInstance(value[key]), enumerable: true, writable: true, configurable: true });
    }
    return own;
  }
  throw new TypeError(`${Object.prototype.toString.call(value)} is no JSON value, so no schema can be held to it`);
}

/**
 * Compile a media definition's schema as Draft-07: why it does not compile,
 * or the validator that holds a value to it. The schema is copied, so the
 * definition's own is never written to.
 * @param {Object|boolean} schema
 * @returns {{compileError: string}|{validator: Validator}}
 */
function compileSchema(schema) {
  let asJson;
  try {
    asJson = schemaInstance(schema);
  } catch (error) {
    return { compileError: `the schema is no JSON value: ${error.message}` };
  }
  const meta = DRAFT_07_META_VALIDATOR.validate(asJson);
  if (!meta.valid) return { compileError: schemaErrorTexts(meta.errors).join('; ') };
  if (typeof schema === 'boolean') return { validator: new Validator(schema, '7', false) };
  const named = schema.$schema;
  if (named !== undefined && named !== DRAFT_07 && named !== DRAFT_07.slice(0, -1)) {
    return { compileError: `the schema names the draft '${named}'; a media definition's schema is of Draft-07 ('${DRAFT_07}') or names none` };
  }
  let validator;
  try {
    validator = new Validator(structuredClone(schema), '7', false);
  } catch (error) {
    return { compileError: error.message };
  }
  for (const each of Object.values(validator.lookup)) {
    if (each === null || typeof each !== 'object' || each.__absolute_ref__ === undefined) continue;
    if (validator.lookup[each.__absolute_ref__] === undefined) {
      return { compileError: `the reference '${each.$ref}' names no schema the schema holds` };
    }
  }
  return { validator };
}

/**
 * Hold a value to a media definition's JSON schema, read as Draft-07. This is
 * the one reading of a media definition's schema: a constant written in a
 * machine is held to it when the machine is resolved (checkConstant), and a
 * value given an argument or a cap's output when it is validated
 * (InputValidator, OutputValidator).
 * @param {Object|boolean} schema
 * @param {*} instance - The value, as `schemaInstance` gives it
 * @returns {{compileError: string}|{violations: string[]}} Why the schema
 *   does not compile, or what the value breaks of it (empty when nothing),
 *   each as "<instance location>: <what is wrong>"
 */
function heldToSchema(schema, instance) {
  const compiled = compileSchema(schema);
  if (compiled.compileError !== undefined) return compiled;
  const result = compiled.validator.validate(instance);
  return { violations: result.valid ? [] : schemaErrorTexts(result.errors) };
}

// ============================================================================
// Resolution: a wiring set over numbered nodes into a MachineStrand whose
// every edge has an explicit source-to-cap-arg assignment and names the
// outputs it takes, anchored by the strand's input roots and output leaves.
//
// Members that name an arg bind first, each to the arg of that name; the
// source must conform to what that arg ACCEPTS. A name written more than once
// gathers, and only a sequence arg may be gathered into. A constant is held to
// the validation of the arg's media definition.
//
// The members that name no arg are matched by type over the args no name
// bound, by minimum-cost assignment in two phases of strict precedence:
// - Cost of pairing source s with arg a: spec(s) - spec(a) if s conforms to
//   what a accepts — how much more the source says than the arg asks;
//   otherwise the pair is impossible.
// - Phase 1 — product: each source claims a distinct arg. Whenever such an
//   assignment exists, this phase decides.
// - Phase 2 — gather: only when no such assignment exists, a sequence arg may
//   absorb several conforming sources (scalar args still take at most one).
// - The minimum-cost assignment of the deciding phase must be unique: a tie
//   is AmbiguousMachineNotation. Where a member stands in its group is never
//   a tiebreaker (it only fixes the item order within one gathered arg).
// ============================================================================

/**
 * Where a resolver reads the definitions a machine names: the caps its steps
 * run and the media definitions its constants are held to.
 *
 * Any object with these two methods serves; `CapDefinitions` is one held in
 * memory. A media URN a cap names is read as the published definition of each
 * shape of its base (`mediaShapeDefinitions`), each found by `mediaDefinition`.
 * @typedef {Object} MachineDefinitions
 * @property {function(string): (Cap|null)} capDefinition - The definition of
 *   the cap a URN names, or null
 * @property {function(string): (MediaDef|null)} mediaDefinition - The
 *   published definition a media URN names (the one held under its
 *   `referenceBase`), or null
 */

/**
 * The definitions a media URN a cap names resolves to in `definitions`: the
 * definition of each shape of its base, in the shapes' order. A URN naming
 * one kind gives one; `media:enc=utf8;text=prose|pip-requirements;!ext` gives
 * the prose definition and the pip requirements definition. Null when
 * `definitions` has no definition of one of the shapes; why one is not held
 * when it may exist is thrown, as `mediaDefinition` throws it.
 * @param {MachineDefinitions} definitions
 * @param {string} urn
 * @returns {MediaDef[]|null}
 */
function mediaShapeDefinitions(definitions, urn) {
  const found = [];
  for (const shape of MediaUrn.fromString(urn).referenceBase().splits()) {
    const definition = definitions.mediaDefinition(shape.toString());
    if (definition === null || definition === undefined) return null;
    found.push(definition);
  }
  return found;
}

/**
 * The title of a media URN, as a cap side is titled: the title of each
 * definition it resolves to, joined by " or ".
 * @param {MediaDef[]} shapeDefinitions - What `mediaShapeDefinitions` gave
 * @returns {string}
 * @throws {Error} When one of them has no title: a title is never made up
 *   from a URN
 */
function titleOfShapes(shapeDefinitions) {
  return shapeDefinitions.map(definition => {
    if (typeof definition.title !== 'string') throw new Error(`media def '${definition.mediaUrn}' has no title`);
    return definition.title;
  }).join(' or ');
}

/**
 * Definitions held in memory, found by URN equivalence: two spellings of one
 * URN find one definition.
 */
class CapDefinitions {
  constructor() {
    this._caps = [];
    this._media = [];
    this._aliases = new Map();
  }

  /** Add cap definitions. A later one for an equivalent URN replaces the earlier. */
  addCaps(caps) {
    for (const cap of caps) {
      if (!(cap instanceof Cap)) throw new Error('a cap definition is a Cap');
      this._caps = this._caps.filter(known => !known.urn.isEquivalent(cap.urn));
      this._caps.push(cap);
    }
    return this;
  }

  /**
   * Add media definitions (each with its `mediaUrn`). A definition is
   * published under a URN that is its own reference base and names one kind:
   * a URN with a tag that lets its key be absent, or one naming a set of
   * values, is a reference to definitions, never one.
   */
  addMediaDefs(defs) {
    for (const def of defs) {
      if (!(def instanceof MediaDef) || typeof def.mediaUrn !== 'string') {
        throw new Error('a media definition is a MediaDef that names its media URN');
      }
      const urn = MediaUrn.fromString(def.mediaUrn);
      const shapes = urn.referenceBase().splits();
      if (shapes.length !== 1 || !shapes[0].isEquivalent(urn)) {
        throw new Error(`media def '${def.mediaUrn}' names no one published kind: it is a reference to the definitions of ${shapes.map(shape => `'${shape}'`).join(', ')}`);
      }
      this._media = this._media.filter(known => !MediaUrn.fromString(known.mediaUrn).isEquivalent(urn));
      this._media.push(def);
    }
    return this;
  }

  /**
   * Register a fabric alias: a name for a cap URN or a media URN. The name is
   * held normalized and the target canonical, as the fabric holds them.
   */
  addAlias(name, target) {
    const kind = classifyAliasTarget(target);
    if (kind === null) throw new Error(`alias '${name}' names '${target}', which is neither a cap URN nor a media URN`);
    const canonical = kind === ALIAS_TARGET_CAP ? CapUrn.fromString(target).toString() : MediaUrn.fromString(target).toString();
    this._aliases.set(normalizeAliasName(name), canonical);
    return this;
  }

  capDefinition(capUrn) {
    const wanted = CapUrn.fromString(capUrn);
    return this._caps.find(cap => cap.urn.isEquivalent(wanted)) || null;
  }

  /**
   * The definition a media URN names: the one published under its
   * `referenceBase`, or null.
   */
  mediaDefinition(mediaUrn) {
    const wanted = MediaUrn.fromString(mediaUrn).referenceBase();
    return this._media.find(def => MediaUrn.fromString(def.mediaUrn).isEquivalent(wanted)) || null;
  }

  /**
   * The definitions a media URN resolves to: the definition of each shape of
   * its base, in the shapes' order (`mediaShapeDefinitions`); null when one
   * is not held.
   * @returns {MediaDef[]|null}
   */
  shapeDefinitions(mediaUrn) {
    return mediaShapeDefinitions(this, mediaUrn);
  }

  /**
   * The title of a media URN: the title of each definition it resolves to,
   * joined by " or " (`titleOfShapes`); null when one is not held.
   * @returns {string|null}
   */
  mediaTitle(mediaUrn) {
    const definitions = this.shapeDefinitions(mediaUrn);
    return definitions === null ? null : titleOfShapes(definitions);
  }

  /**
   * The URN a fabric alias names, or null. A name that is not a well-formed
   * alias name is no alias.
   */
  aliasTarget(name) {
    if (!isAliasToken(name)) return null;
    const normalized = normalizeAliasName(name);
    return this._aliases.has(normalized) ? this._aliases.get(normalized) : null;
  }

  /**
   * The name a cap or media URN is displayed by: of the aliases that name
   * it, the shortest, ties alphabetical. Null when none does. The same
   * question FabricRegistryClient answers, so either can name the caps of a
   * machine written out.
   */
  displayAliasForUrn(urn) {
    const kind = classifyAliasTarget(urn);
    if (kind === null) return null;
    const canonical = kind === ALIAS_TARGET_CAP ? CapUrn.fromString(urn).toString() : MediaUrn.fromString(urn).toString();
    const names = [...this._aliases.entries()].filter(([, target]) => target === canonical).map(([name]) => name);
    return selectDisplayAlias(names);
  }
}

function mustMedia(text, what) {
  try {
    return MediaUrn.fromString(text);
  } catch (error) {
    throw new Error(`cap registry invariant: ${what} is a valid media URN: '${text}': ${error.message}`);
  }
}

/**
 * Hold a constant to the validation of the arg it is bound to: the rules and
 * the schema the arg's media definitions declare. A constant is a value like
 * any other the arg is given; it is known when the machine is resolved, so
 * that is when it is checked.
 */
function checkConstant(definitions, capUrn, arg, value, strandIndex) {
  const refused = reason => abstractionError.constantFailsValidation(
    strandIndex, capUrn, arg.name, constantText(value), reason);
  // Without the definitions there is nothing to hold the constant to, and a
  // constant nobody checked is not bound. The constant is refused only when
  // the definitions hold no such definition; one the registry could not give
  // is reported as what kept it. The arg's URN resolves to the definition of
  // each shape of its base, and the constant is bound when it is a value of
  // some one of them.
  const shapes = lookupDefinition(urn => mediaShapeDefinitions(definitions, urn), arg.media_urn,
    () => refused(`the media definition of '${arg.media_urn}' is not available, so the constant cannot be validated`));
  const refusalOf = definition => {
    if (definition.validation !== null && definition.validation !== undefined) {
      let rule;
      try {
        rule = validationViolation(definition.validation, value);
      } catch (error) {
        return error.message;
      }
      if (rule !== null) return `it breaks the rule: ${rule}`;
    }
    if (definition.schema !== null && definition.schema !== undefined) {
      let instance;
      try {
        instance = schemaInstance(value);
      } catch (error) {
        return `it cannot be held to its schema: ${error.message}`;
      }
      const judged = heldToSchema(definition.schema, instance);
      if (judged.compileError !== undefined) return `its schema does not compile: ${judged.compileError}`;
      if (judged.violations.length > 0) return `it does not match the schema: ${judged.violations.join('; ')}`;
    }
    return null;
  };
  const refusals = [];
  for (const definition of shapes) {
    const refusal = refusalOf(definition);
    if (refusal === null) return;
    refusals.push(`media def '${definition.mediaUrn}': ${refusal}`);
  }
  throw refused(refusals.join('; '));
}

/**
 * Why the unnamed members of a wiring could not be placed. It speaks in
 * positions — of the sources and args the matching was given — because what a
 * source or an arg is CALLED is its caller's to say.
 */
class MatchFailure extends Error {
  constructor(source = 0, undecided = null) {
    super(undecided !== null ? 'the types leave more than one answer' : `source ${source} fits no arg left for it`);
    this.name = 'MatchFailure';
    /** The types leave more than one answer, and `undecided` says about which sources. */
    this.ambiguous = undecided !== null;
    /** Otherwise, the source that fits no arg left for it. */
    this.source = source;
    /** Each source the minimum-cost assignments place differently, and the args they place it on. */
    this.undecided = undecided || [];
  }
}

/**
 * Every source→arg assignment of minimum total cost. `canGather[a]` gives arg
 * `a` unbounded capacity (a sequence arg in the gather phase); otherwise the
 * arg is claimed by at most one source. Empty when there is no assignment.
 */
function minimumAssignments(cost, mustBind, canGather) {
  const argCount = cost.length > 0 ? cost[0].length : 0;
  let bestCost = null;
  let best = [];
  const current = new Array(cost.length).fill(0);
  const used = new Array(argCount).fill(false);
  const place = source => {
    if (source === cost.length) {
      // A placement that leaves out the arg that must be bound is not an
      // assignment.
      if (mustBind !== null && !current.includes(mustBind)) return;
      const total = current.reduce((sum, arg, at) => sum + cost[at][arg], 0);
      if (bestCost === null || total < bestCost) {
        bestCost = total;
        best = [[...current]];
      } else if (total === bestCost) {
        best.push([...current]);
      }
      return;
    }
    for (let arg = 0; arg < argCount; arg += 1) {
      if ((used[arg] && !canGather[arg]) || cost[source][arg] === null) continue;
      const wasUsed = used[arg];
      used[arg] = true;
      current[source] = arg;
      place(source + 1);
      used[arg] = wasUsed;
    }
  };
  place(0);
  return best;
}

/**
 * The one minimum-cost assignment, as pairs — or, when several tie, a failure
 * naming the sources they disagree about.
 */
function oneAssignment(best, sources, args) {
  if (best.length === 1) {
    const pairs = best[0].map((arg, source) => [args[arg], sources[source]]);
    // Stable, and the pairs are in source order.
    pairs.sort((a, b) => compareMediaUrns(a[0], b[0]));
    return pairs;
  }
  const undecided = [];
  for (let source = 0; source < sources.length; source += 1) {
    const placed = [...new Set(best.map(assignment => assignment[source]))].sort((a, b) => a - b);
    if (placed.length >= 2) undecided.push([source, placed]);
  }
  throw new MatchFailure(0, undecided);
}

/**
 * Whether a cap's main output says what the cap gives, so that what it
 * produces there is a complete thing: it does unless the cap's effect is none
 * or patch, whose main output says how what it gives follows from what it
 * takes (07 §What a cap gives).
 *
 * @param {Cap} definition
 * @returns {boolean}
 */
function mainOutputIsGiven(definition) {
  const effect = definition.urn.getEffect();
  return effect !== CapEffect.NONE && effect !== CapEffect.PATCH;
}

/**
 * The node a wiring sends on its cap's main input, when the wiring says which:
 * the member named for the main input, or the wiring's one unnamed member.
 * `null` when the cap takes no input, or when only matching by type can tell.
 *
 * @param {Object} wiring
 * @param {Cap} definition
 * @returns {number|null}
 */
function mainInputNode(wiring, definition) {
  const inSpec = MediaUrn.fromString(definition.urn.getInSpec());
  if (inSpec.isEquivalent(mustMedia(MEDIA_VOID, 'media:void'))) return null;
  const main = definition.mainInputArg();
  if (main === null) return null;
  const named = wiring.namedSources.find(([name]) => name === main.name);
  if (named !== undefined) return named[1].isConstant ? null : named[1].node;
  return wiring.sourceNodeIds.length === 1 ? wiring.sourceNodeIds[0] : null;
}

/**
 * Whether `output` is the cap's main output.
 *
 * @param {Cap} definition
 * @param {CapOutput} output
 * @returns {boolean}
 */
function isMainOutput(definition, output) {
  const main = definition.mainOutput();
  return main !== null && main.name === output.name;
}

/**
 * Whether a source fits a type an arg accepts. A source that is what a step
 * gave (`given`) is a complete thing: what it does not mention it does not
 * have, so it fits a type it satisfies. A source the text or an input anchor
 * typed is a type, and fits a type it conforms to (04 §Complete things).
 *
 * @param {MediaUrn} source
 * @param {boolean} given
 * @param {MediaUrn} accepts
 * @returns {boolean}
 */
function sourceFits(source, given, accepts) {
  return given ? source.satisfies(accepts) : source.conformsTo(accepts);
}

/**
 * Match a wiring's sources to a cap's args by minimum total signed
 * specificity distance, with a uniqueness requirement.
 *
 * `sourceGiven[s]` says that `sources[s]` is what a step gave, a complete
 * thing; otherwise it is a written type (see `sourceFits`).
 *
 * 1. Product — each source claims a distinct arg. It wins whenever such an
 *    assignment exists, including the hard failure on tied minimum-cost
 *    assignments.
 * 2. Gather — only when no such assignment exists: a sequence arg may absorb
 *    several sources that fit it; a scalar arg still takes at most one.
 *
 * `mustBind` is the index of the arg an assignment MUST bind — the cap's main
 * input, when these sources are what can feed it — or null.
 *
 * @param {MediaUrn[]} sources
 * @param {boolean[]} sourceGiven
 * @param {MediaUrn[]} args - What each arg accepts
 * @param {boolean[]} argIsSequence
 * @param {number|null} mustBind
 * @returns {Array<[MediaUrn, MediaUrn]>} Pairs `[arg, source]` sorted by arg
 *   URN (stably: sources gathered into one arg keep their declaration order).
 * @throws {MatchFailure}
 */
function matchSourcesToArgs(sources, sourceGiven, args, argIsSequence, mustBind) {
  if (sources.length !== sourceGiven.length) {
    throw new Error(`every source says whether a step gave it: ${sources.length} sources, ${sourceGiven.length} flags`);
  }
  const hasSequenceArg = argIsSequence.some(Boolean);
  const fits = (position, arg) => sourceFits(sources[position], sourceGiven[position], arg);
  const cost = sources.map((source, position) => {
    if (!args.some(arg => fits(position, arg))) throw new MatchFailure(position);
    // The signed specificity distance: how much more the source says than the
    // arg asks. A complete source may say less than an arg it satisfies, so it
    // may be negative.
    return args.map(arg => (fits(position, arg) ? source.specificity() - arg.specificity() : null));
  });
  // An assignment binds the arg that MUST be bound: a way of placing the
  // sources that leaves the main input out is not an assignment at all. It is
  // a constraint, not a tiebreak.
  let bound = mustBind;
  if (bound !== null && !cost.some(row => row[bound] !== null)) bound = null;
  // Phase 1: product.
  if (sources.length <= args.length) {
    const best = minimumAssignments(cost, bound, new Array(args.length).fill(false));
    // A tie among minimum-cost assignments is a hard ambiguity; it never falls
    // through to gather, which would mask it.
    if (best.length > 0) return oneAssignment(best, sources, args);
  }
  // Phase 2: gather.
  if (!hasSequenceArg) throw new MatchFailure(0);
  const best = minimumAssignments(cost, bound, argIsSequence);
  if (best.length === 0) throw new MatchFailure(0);
  return oneAssignment(best, sources, args);
}

/**
 * The canonical structural order of edges that are ready together: the cap
 * URN; the assignment element-wise (the arg's slot URN, then the source — a
 * node by its URN, a constant by its text, after every node), a shorter one
 * that is a prefix of a longer one first; the outputs likewise (the output's
 * URN, then its node's URN); the isLoop flag.
 */
function compareEdges(a, b, nodes) {
  const byCap = compareCapUrns(a.capUrn, b.capUrn);
  if (byCap !== 0) return byCap;
  const compareSource = (left, right) => {
    if (left.isConstant !== right.isConstant) return left.isConstant ? 1 : -1;
    if (left.isConstant) return compareStrings(constantText(left.constant), constantText(right.constant));
    return compareMediaUrns(nodes[left.node], nodes[right.node]);
  };
  const shared = Math.min(a.assignment.length, b.assignment.length);
  for (let i = 0; i < shared; i += 1) {
    const bySlot = compareMediaUrns(a.assignment[i].capArgMediaUrn, b.assignment[i].capArgMediaUrn);
    if (bySlot !== 0) return bySlot;
    const bySource = compareSource(a.assignment[i].source, b.assignment[i].source);
    if (bySource !== 0) return bySource;
  }
  if (a.assignment.length !== b.assignment.length) return a.assignment.length - b.assignment.length;
  const sharedOutputs = Math.min(a.outputs.length, b.outputs.length);
  for (let i = 0; i < sharedOutputs; i += 1) {
    const byUrn = compareMediaUrns(a.outputs[i].outputMediaUrn, b.outputs[i].outputMediaUrn);
    if (byUrn !== 0) return byUrn;
    const byNode = compareMediaUrns(nodes[a.outputs[i].node], nodes[b.outputs[i].node]);
    if (byNode !== 0) return byNode;
  }
  if (a.outputs.length !== b.outputs.length) return a.outputs.length - b.outputs.length;
  return (a.isLoop ? 1 : 0) - (b.isLoop ? 1 : 0);
}

/**
 * Kahn's algorithm over the data-flow dependencies of the edges, ready edges
 * taken in canonical order. Edge B depends on edge A iff B is given a node A
 * produces. The edges given are acyclic: steps that wait on one another are
 * refused when the steps are placed.
 */
function topoSort(edges, nodes) {
  const producersOf = new Map();
  edges.forEach((edge, index) => {
    for (const node of edge.outputNodes()) {
      if (!producersOf.has(node)) producersOf.set(node, []);
      producersOf.get(node).push(index);
    }
  });
  const indegree = new Array(edges.length).fill(0);
  const successors = edges.map(() => []);
  edges.forEach((edge, bIndex) => {
    for (const source of edge.sourceNodes()) {
      for (const aIndex of producersOf.get(source) || []) {
        successors[aIndex].push(bIndex);
        indegree[bIndex] += 1;
      }
    }
  });
  const order = (i, j) => compareEdges(edges[i], edges[j], nodes) || i - j;
  const ready = edges.map((_, i) => i).filter(i => indegree[i] === 0).sort(order);
  const result = [];
  while (ready.length > 0) {
    const index = ready.shift();
    result.push(index);
    for (const successor of successors[index]) {
      indegree[successor] -= 1;
      if (indegree[successor] === 0) {
        ready.push(successor);
        ready.sort(order);
      }
    }
  }
  if (result.length < edges.length) {
    throw new Error(`${edges.length - result.length} of ${edges.length} placed steps wait on one another`);
  }
  return result;
}

/**
 * One wiring with its source and target slots already numbered against a
 * parallel nodes list. The resolver does no URN-based interning of its own:
 * two distinct nodes whose URNs are equivalent stay distinct, which is what
 * lets notation honor the identity of node names.
 *
 * @typedef {Object} PreInternedWiring
 * @property {string} tokenId - The step's stable identity
 * @property {CapUrn} capUrn
 * @property {Array<[string, BindingSource]>} namedSources - Members that say
 *   which arg they are for, by the arg's NAME; they bind first, as written
 * @property {number[]} sourceNodeIds - Members that name no arg: matched by type
 * @property {Array<{node: number, name: (string|null)}>} targets - The outputs
 *   taken, by their names (null: the main output). Empty: a sink.
 * @property {StepPolicy} policy
 * @property {string[]} includedAs
 */

/**
 * Resolve a wiring set into a MachineStrand.
 * @param {MediaUrn[]} nodes
 * @param {PreInternedWiring[]} wirings
 * @param {MachineDefinitions} definitions
 * @param {number} strandIndex
 * @returns {MachineStrand}
 */
function resolvePreInterned(nodes, wirings, definitions, strandIndex) {
  return resolveWirings(nodes, null, wirings, definitions, strandIndex);
}

/**
 * `resolvePreInterned` for wirings read from notation: `nodeNames` is the name
 * the text gave each node, so that a refusal about a member can say which.
 */
function resolveNamedWirings(nodes, nodeNames, wirings, definitions, strandIndex) {
  if (nodes.length !== nodeNames.length) {
    throw new Error('every node of a strand read from notation has a name');
  }
  return resolveWirings(nodes, nodeNames, wirings, definitions, strandIndex);
}

function resolveWirings(nodes, nodeNames, wirings, definitions, strandIndex) {
  if (wirings.length === 0) throw abstractionError.noCapabilitySteps();

  // Step 0: the outputs each wiring takes, by the names its targets wrote, and
  // with them the cardinality of every node: a node holds a sequence, in the
  // scope it lives in, iff the output that produces it is declared one.
  //
  // A node some wiring produces from a declared output holds what that step
  // gives, a complete thing. The main output of an effect=none or
  // effect=patch cap says how what it gives follows from what it takes, not
  // what it gives, so a node it produces holds what it gives for what it is
  // sent: a complete thing when what it is sent is one (read below), and
  // otherwise a type, as every node nothing produces holds: one the text or an
  // input anchor wrote.
  const nodeIsSequence = new Array(nodes.length).fill(false);
  const nodeIsGiven = new Array(nodes.length).fill(false);
  const defs = [];
  const wiringOutputs = [];
  for (const wiring of wirings) {
    const capUrn = wiring.capUrn.toString();
    const definition = lookupDefinition(urn => definitions.capDefinition(urn), capUrn,
      () => abstractionError.unknownCap(capUrn));
    defs.push(definition);
    if (wiring.policy.retry > 0) {
      const streaming = definition.getOutputs().find(output => output.streaming);
      if (streaming) {
        throw abstractionError.retryOnStreamingStep(strandIndex, capUrn, wiring.policy.retry, streaming.name);
      }
    }
    const outputs = [];
    for (const target of wiring.targets) {
      let output;
      if (target.name === null) {
        // The unnamed target takes the main output.
        output = definition.mainOutput();
        if (output === null) throw abstractionError.noMainOutput(strandIndex, capUrn);
      } else {
        output = definition.outputNamed(target.name);
        if (output === null) {
          throw abstractionError.unknownOutputName(strandIndex, capUrn, target.name,
            definition.getOutputs().map(each => each.name));
        }
      }
      const outputMediaUrn = mustMedia(output.media_urn, 'every output media_urn');
      if (outputs.some(taken => taken.outputMediaUrn.isEquivalent(outputMediaUrn))) {
        throw abstractionError.outputTakenTwice(strandIndex, capUrn, output.name);
      }
      nodeIsSequence[target.node] = output.is_sequence === true;
      nodeIsGiven[target.node] = mainOutputIsGiven(definition) || !isMainOutput(definition, output);
      outputs.push(new EdgeOutput(outputMediaUrn, output.name, target.node));
    }
    // Canonical order, like the assignment's.
    outputs.sort((a, b) => compareMediaUrns(a.outputMediaUrn, b.outputMediaUrn));
    wiringOutputs.push(outputs);
  }

  // What an effect=none or effect=patch step gives a complete thing is a
  // complete thing: its main output's node holds what the step gives for what
  // it is sent, so it is given when the node it is sent on its main input is.
  // Read again until nothing changes, so a chain of such steps is typed
  // whatever order it is written in.
  const passesThrough = [];
  wirings.forEach((wiring, index) => {
    const definition = defs[index];
    if (mainOutputIsGiven(definition)) return;
    const sent = mainInputNode(wiring, definition);
    if (sent === null) return;
    const main = definition.mainOutput();
    for (const target of wiring.targets) {
      if (target.name === null || (main !== null && main.name === target.name)) {
        passesThrough.push([sent, target.node]);
      }
    }
  });
  for (let changed = true; changed;) {
    changed = false;
    for (const [sent, given] of passesThrough) {
      if (nodeIsGiven[sent] && !nodeIsGiven[given]) {
        nodeIsGiven[given] = true;
        changed = true;
      }
    }
  }

  // Step 1: per-wiring binding of sources to cap args. Named members bind
  // first; the rest are matched by type over the args no name bound.
  const voidUrn = mustMedia(MEDIA_VOID, 'media:void');
  const shapes = [];
  const assignments = [];
  wirings.forEach((wiring, index) => {
    const definition = defs[index];
    const capUrn = wiring.capUrn.toString();
    const args = definition.args;
    const capInSpec = mustMedia(definition.urn.getInSpec(), "a cap's in=");
    let primaryArgIndex = null;
    if (!capInSpec.isEquivalent(voidUrn)) {
      const found = args.findIndex(arg => arg.isMainInput(capInSpec));
      if (found < 0) throw abstractionError.capDoesNotDeclareInput(strandIndex, capUrn);
      primaryArgIndex = found;
    }
    // Every arg, by what it ACCEPTS (the type a source must fit) and by
    // its SLOT (its media_urn, the identity a binding records and the URN its
    // stream is delivered under). How an arg is supplied on a command line
    // plays no part: every arg can be bound by a wiring.
    const argAccepts = args.map(arg => mustMedia(arg.acceptedUrn(), 'what every arg accepts'));
    const argSlots = args.map(arg => mustMedia(arg.media_urn, 'every cap arg media_urn'));

    // Named members bind first.
    const bindings = [];
    const namedCount = new Array(args.length).fill(0);
    for (const [name, source] of wiring.namedSources) {
      const argIndex = args.findIndex(arg => arg.name === name);
      if (argIndex < 0) {
        throw abstractionError.unknownArgName(strandIndex, capUrn, name, args.map(arg => arg.name));
      }
      if (source.isConstant) {
        checkConstant(definitions, capUrn, args[argIndex], source.constant, strandIndex);
      } else {
        const sourceUrn = nodes[source.node];
        if (!sourceFits(sourceUrn, nodeIsGiven[source.node], argAccepts[argIndex])) {
          throw abstractionError.sourceDoesNotConformToArg(strandIndex, capUrn, name,
            argAccepts[argIndex].toString(), sourceUrn.toString());
        }
      }
      namedCount[argIndex] += 1;
      bindings.push(new EdgeAssignmentBinding(argSlots[argIndex], args[argIndex].name, source));
    }
    namedCount.forEach((count, argIndex) => {
      if (count > 1 && !args[argIndex].is_sequence) {
        throw abstractionError.argBoundTwice(strandIndex, capUrn, args[argIndex].name, count);
      }
    });

    // The unnamed members are matched by type over the args no name bound.
    const free = args.map((_, i) => i).filter(i => namedCount[i] === 0);
    const freeAccepts = free.map(i => argAccepts[i]);
    const freeIsSequence = free.map(i => args[i].is_sequence === true);
    // The main input, when no named member bound it.
    const mustBind = primaryArgIndex !== null && free.includes(primaryArgIndex) ? free.indexOf(primaryArgIndex) : null;
    const sourceUrns = wiring.sourceNodeIds.map(nodeId => nodes[nodeId]);
    const sourceGiven = wiring.sourceNodeIds.map(nodeId => nodeIsGiven[nodeId]);
    if (sourceUrns.length > 0) {
      let matched;
      try {
        matched = matchSourcesToArgs(sourceUrns, sourceGiven, freeAccepts, freeIsSequence, mustBind);
      } catch (failure) {
        if (!(failure instanceof MatchFailure)) throw failure;
        if (!failure.ambiguous) {
          throw abstractionError.unmatchedSourceInCapArgs(strandIndex, capUrn, sourceUrns[failure.source].toString());
        }
        // Which members the types leave open, by the names the text gave
        // them, and the args each could go to.
        const members = failure.undecided.map(([source, on]) => new UndecidedMember(
          nodeNames !== null ? nodeNames[wiring.sourceNodeIds[source]] : '',
          sourceUrns[source].toString(),
          on.map(arg => args[free[arg]].name),
        ));
        throw abstractionError.ambiguousMachineNotation(strandIndex, capUrn, members);
      }
      // The matching answers in URNs. Each accepted URN is translated back to
      // its slot identity, and each source URN to its position among the
      // wiring's unnamed sources, walking the positions not yet taken so that
      // two sources that share a URN stay two.
      const consumed = new Array(wiring.sourceNodeIds.length).fill(false);
      for (const [argUrn, sourceUrn] of matched) {
        const argAt = freeAccepts.findIndex(accepts => accepts.isEquivalent(argUrn));
        const sourceAt = wiring.sourceNodeIds.findIndex((nodeId, position) =>
          !consumed[position] && nodes[nodeId].isEquivalent(sourceUrn));
        if (argAt < 0 || sourceAt < 0) throw new Error('the matching answered in a URN it was not given');
        consumed[sourceAt] = true;
        bindings.push(new EdgeAssignmentBinding(argSlots[free[argAt]], args[free[argAt]].name,
          BindingSource.ofNode(wiring.sourceNodeIds[sourceAt])));
      }
    }
    // Sorted by slot identity, stably: several bindings gathered onto one arg
    // keep their declaration order — the gathered sequence's item order.
    bindings.sort((a, b) => compareMediaUrns(a.capArgMediaUrn, b.capArgMediaUrn));
    // A cap that takes an input is given it.
    if (primaryArgIndex !== null) {
      const mainSlot = argSlots[primaryArgIndex];
      if (!bindings.some(binding => binding.capArgMediaUrn.isEquivalent(mainSlot))) {
        throw abstractionError.mainInputUnbound(strandIndex, capUrn, args[primaryArgIndex].name);
      }
    }
    // What the step is given, as far as iteration is concerned. A constant
    // is one value wherever the step runs.
    const members = [];
    for (const binding of bindings) {
      if (binding.source.isConstant) continue;
      const argIndex = argSlots.findIndex(slot => slot.isEquivalent(binding.capArgMediaUrn));
      members.push({ node: binding.source.node, argIsSequence: args[argIndex].is_sequence === true });
    }
    const outputs = wiringOutputs[index].map(output => ({ node: output.node, isSequence: nodeIsSequence[output.node] }));
    shapes.push({ members, outputs });
    assignments.push(bindings);
  });

  // Step 2: which steps map. Iteration is DERIVED from cardinality, never
  // authored. Notation has no run, so an input of the machine is one value.
  let iteration;
  try {
    iteration = iterationOf(shapes, () => false);
  } catch (error) {
    if (error instanceof CyclicSteps) throw abstractionError.cyclicMachineStrand(strandIndex);
    throw error;
  }
  const indexedEdges = wirings.map((wiring, index) => new MachineEdge(
    wiring.capUrn, assignments[index], wiringOutputs[index], wiring.tokenId, {
      policy: wiring.policy,
      includedAs: wiring.includedAs,
      isLoop: iteration.steps()[index].maps,
    }));

  // Step 3: canonical edge order.
  const edges = topoSort(indexedEdges, nodes).map(index => indexedEdges[index]);

  // Step 4: anchors. Every node is a source or an output of some step; one
  // nothing produces is an input of the strand, one nothing consumes an
  // output of it.
  const produced = new Set(edges.flatMap(edge => edge.outputNodes()));
  const consumedNodes = new Set(edges.flatMap(edge => edge.sourceNodes()));
  const inputAnchorIds = [];
  const outputAnchorIds = [];
  for (let nodeId = 0; nodeId < nodes.length; nodeId += 1) {
    if (!produced.has(nodeId) && !consumedNodes.has(nodeId)) {
      throw new Error(`node ${nodeId} of strand ${strandIndex} is touched by no wiring`);
    }
    if (!produced.has(nodeId)) inputAnchorIds.push(nodeId);
    if (!consumedNodes.has(nodeId)) outputAnchorIds.push(nodeId);
  }
  // Anchors come by the URN they hold, then by node id, so the result is
  // stable across node-allocation orders that yield equivalent strands.
  const byUrnThenId = (a, b) => compareMediaUrns(nodes[a], nodes[b]) || a - b;
  inputAnchorIds.sort(byUrnThenId);
  outputAnchorIds.sort(byUrnThenId);
  return new MachineStrand(nodes, edges, inputAnchorIds, outputAnchorIds, nodeIsSequence);
}

// ============================================================================
// Machines in step position: where another machine's notation comes from, and
// what a machine looks like to the machine that includes it.
//
// A header `alias machine "<reference>"` names another machine. The reference
// is an opaque string: the host resolves it through one interface,
// MachineSource. The parser reads the referenced notation, resolves it on its
// own, and writes its steps into the including machine with node positions of
// their own (capdag/docs/09-machine-notation.md, §Machines in step position).
// ============================================================================

/** Why a reference did not yield a machine. */
class MachineSourceError extends Error {
  /**
   * @param {string} details - What the source found
   * @param {boolean} [noSource] - The notation is being read with nothing to
   *   resolve references against
   */
  constructor(details = '', noSource = false) {
    super(noSource ? 'there is nothing to resolve machine references against' : details);
    this.name = 'MachineSourceError';
    this.noSource = noSource;
    this.details = details;
  }
}

/**
 * Where the machines named in machine headers come from. `load(reference,
 * including)` returns `{ id, notation }`: what the source knows the machine by
 * (two references to one machine yield one id — it is what a circle of
 * inclusions is recognized by, and what a reference written inside it is
 * resolved relative to) and its notation. `including` is the id of the machine
 * whose header wrote the reference, or null when that machine came from no
 * place the source knows. It throws MachineSourceError when the reference
 * yields no machine.
 */
class MachineSource {
  load(_reference, _including) {
    throw new Error('a MachineSource says how it loads a machine');
  }
}

/** The source of a host that resolves no references. A machine header read against it is refused. */
class NoMachineSource extends MachineSource {
  load() {
    throw new MachineSourceError('', true);
  }
}

/**
 * The id a FileMachineSource gives the machine in the file at `path`: what to
 * name the including machine by, so that its own references are read relative
 * to it and an inclusion of it is recognized.
 */
function fileMachineId(filePath) {
  const { fs } = nodeModules('reading a machine from a file');
  try {
    return fs.realpathSync(filePath);
  } catch (error) {
    throw new MachineSourceError(`${filePath}: ${error.message}`);
  }
}

/**
 * Machines in files. A reference is a path: relative to the directory of the
 * including file, or to the base when the including machine came from no
 * file. A machine's id is its file's canonical path.
 */
class FileMachineSource extends MachineSource {
  constructor(base) {
    super();
    this._base = base;
  }

  load(reference, including) {
    const { fs, path } = nodeModules('reading a machine from a file');
    const directory = including === null ? this._base : path.dirname(including);
    const filePath = path.join(directory, reference);
    const id = fileMachineId(filePath);
    let notation;
    try {
      notation = new TextDecoder('utf-8', { fatal: true }).decode(fs.readFileSync(filePath));
    } catch (error) {
      throw new MachineSourceError(`${filePath}: ${error.message}`);
    }
    return { id, notation };
  }
}

/**
 * Machines in memory, each under the reference that names it. A reference
 * names the same machine wherever it is written. For a host that loads the
 * machines a notation refers to before it parses, and for tests.
 */
class MapMachineSource extends MachineSource {
  constructor() {
    super();
    this._machines = new Map();
  }

  /** Hold `notation` under `reference`. */
  insert(reference, notation) {
    this._machines.set(reference, notation);
    return this;
  }

  load(reference) {
    if (!this._machines.has(reference)) {
      throw new MachineSourceError(`no machine is held under "${reference}"`);
    }
    return { id: reference, notation: this._machines.get(reference) };
  }
}

/**
 * A machine as the machine that includes it sees it: its inputs and outputs,
 * by the names its notation wrote, and its steps — each step with every member
 * under the name of the arg its own resolution bound it to and every target
 * under the name of the output it takes. Written into another machine, a step
 * binds what it bound alone: nothing about where it is included can change it.
 */
class IncludedMachine {
  constructor() {
    /** Every input anchor, by name, with the media it holds. */
    this.inputs = [];
    this.outputs = [];
    /** Every node, by name, with the media it holds in the machine as it resolved alone. */
    this.nodeMedia = [];
    /** `{ capUrn, policy, members: [[argName, {isConstant, node, constant}]], targets: [[outputName, node]], includedAs }` */
    this.steps = [];
  }

  inputNames() {
    return this.inputs.map(([name]) => name);
  }

  outputNames() {
    return this.outputs.map(([name]) => name);
  }

  /** The media the input of that name holds, or null. */
  input(name) {
    const found = this.inputs.find(([each]) => each === name);
    return found ? found[1] : null;
  }

  /** The media the output of that name holds, or null. */
  output(name) {
    const found = this.outputs.find(([each]) => each === name);
    return found ? found[1] : null;
  }
}

/**
 * Read a resolved machine, with the names its notation wrote (`names[i]` maps
 * a node name of strand `i` to its node id).
 * @param {Machine} machine
 * @param {Array<Map<string, number>>} names
 * @returns {IncludedMachine}
 */
function includedMachineOf(machine, names) {
  const included = new IncludedMachine();
  machine.strands().forEach((strand, strandIndex) => {
    const nameOf = new Map([...names[strandIndex].entries()].map(([name, id]) => [id, name]));
    const name = id => {
      if (!nameOf.has(id)) throw new Error('the parser names every node of a strand it resolved');
      return nameOf.get(id);
    };
    const anchors = ids => ids.map(id => [name(id), strand.nodeUrn(id)])
      .sort((a, b) => compareStrings(a[0], b[0]));
    included.nodeMedia.push(...anchors(strand.nodes().map((_, id) => id)));
    included.inputs.push(...anchors(strand.inputAnchorIds()));
    included.outputs.push(...anchors(strand.outputAnchorIds()));
    for (const edge of strand.edges()) {
      included.steps.push({
        capUrn: edge.capUrn,
        policy: edge.policy,
        includedAs: [...edge.includedAs],
        members: edge.assignment.map(binding => [binding.argName, binding.source.isConstant
          ? { isConstant: true, node: null, constant: binding.source.constant }
          : { isConstant: false, node: name(binding.source.node), constant: undefined }]),
        targets: edge.outputs.map(output => [output.outputName, name(output.node)]),
      });
    }
  });
  return included;
}

// ============================================================================
// The notation parser: the grammar, then anchor realization.
//
// 1. Lexical / grammatical — `parseSyntax` reads the text into statements.
//    Failures here surface as MachineSyntaxError.
// 2. Resolution — the wirings are partitioned into connected components (one
//    per maximal set of wirings sharing node names), each component is given
//    to the resolver, and the resulting strands are assembled into a Machine
//    in the order each component first appears. Failures here surface as
//    MachineAbstractionError.
//
// The media URN of a node: every node has one URN, derived from the wirings
// that touch it; where a member stands in its group never decides it (09 §The
// URN of a node):
// - a node some step produces has the URN of what that output carries;
// - a node nothing produces, as a named member, has the accepted type of the
//   arg it names;
// - as an unnamed member that nothing else gives a URN, it has the accepted
//   type of the step's main input — at most one such member per wiring, and
//   only while no named member bound the main input (UntypedMachineInput
//   otherwise);
// - of two URNs given to one node, one must be inside the other
//   (NodeMediaConflict otherwise); the node has the narrower.
// ============================================================================

function rawSourceNodes(wiring) {
  return wiring.sources.filter(member => !member.value.isConstant).map(member => member.value.node);
}

function rawNodes(wiring) {
  return [...rawSourceNodes(wiring), ...wiring.targets.map(target => target.node)];
}

function rawUnnamedNodes(wiring) {
  return wiring.sources.filter(member => member.name === null && !member.value.isConstant)
    .map(member => member.value.node);
}

/** A tiny union-find structure for the connected-components partition. */
class UnionFind {
  constructor(count) {
    this._parent = Array.from({ length: count }, (_, i) => i);
    this._rank = new Array(count).fill(0);
  }

  find(x) {
    while (this._parent[x] !== x) {
      this._parent[x] = this._parent[this._parent[x]];
      x = this._parent[x];
    }
    return x;
  }

  union(a, b) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra === rb) return;
    if (this._rank[ra] < this._rank[rb]) this._parent[ra] = rb;
    else if (this._rank[ra] > this._rank[rb]) this._parent[rb] = ra;
    else { this._parent[rb] = ra; this._rank[ra] += 1; }
  }
}

/**
 * The connected components of a wiring set: two wirings are in one iff a path
 * of shared node names joins them. A wiring that touches no node at all
 * (`() -> tick -> ()`) is a component of its own. Components come in the
 * order each first appears; each lists its wirings in the order written.
 */
function componentsOf(wirings) {
  const union = new UnionFind(wirings.length);
  const firstWiring = new Map();
  wirings.forEach((wiring, index) => {
    for (const node of rawNodes(wiring)) {
      if (firstWiring.has(node)) union.union(firstWiring.get(node), index);
      else firstWiring.set(node, index);
    }
  });
  const groups = new Map();
  wirings.forEach((_, index) => {
    const root = union.find(index);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(index);
  });
  return [...groups.values()].sort((a, b) => a[0] - b[0]);
}

/**
 * Give `node` the URN `media`, beside any URN it was already given: one of the
 * two must be inside the other, and the node holds the narrower. Two types can
 * score the same and still differ (`ext=a|b` and `ext=a|b|c`), so specificity
 * never decides it.
 */
function giveMedia(nodeMedia, node, media) {
  const existing = nodeMedia.get(node);
  if (existing === undefined) {
    nodeMedia.set(node, media);
    return;
  }
  const narrower = narrowerOf(existing, media);
  if (narrower === null) {
    throw abstractionError.nodeMediaConflict(node, existing.toString(), media.toString());
  }
  if (narrower) nodeMedia.set(node, media);
}

/**
 * Whether `given` should replace `held` as one node's type: true when `given`
 * is strictly inside `held`, false when `held` is inside `given` (equivalent
 * types included), null when neither is inside the other.
 */
function narrowerOf(held, given) {
  const givenInside = given.conformsTo(held);
  const heldInside = held.conformsTo(given);
  if (heldInside) return false;
  if (givenInside) return true;
  return null;
}

/**
 * Every place each node is bound into, as `{accepts, mainOf}`: what it is
 * accepted as there, and, when the node is a cap step's main member, that
 * step's index among the steps (null otherwise). A node is bound by name into a
 * cap's arg or a machine's input, or unnamed into a cap's main input, as its
 * one unnamed member or as one of the members its main input gathers when it
 * takes a sequence. Only a member bound by the main arg's name, or the step's
 * one unnamed member, is the step's main member.
 */
function nodeBindings(wirings, steps, machines, media) {
  const bindings = new Map();
  const bind = (node, binding) => {
    if (!bindings.has(node)) bindings.set(node, []);
    bindings.get(node).push(binding);
  };
  for (const wiring of wirings) {
    const machine = machines.get(wiring.capAlias);
    if (machine === undefined) continue;
    for (const member of wiring.sources) {
      if (member.name === null || member.value.isConstant) continue;
      const accepts = machine.input(member.name);
      if (accepts !== null) bind(member.value.node, { accepts, mainOf: null });
    }
  }
  steps.forEach(({ wiring, definition, inMedia }, index) => {
    const mainArg = inMedia === null ? undefined : definition.args.find(arg => arg.isMainInput(inMedia));
    let mainNamed = false;
    for (const member of wiring.sources) {
      if (member.name === null || member.value.isConstant) continue;
      // A name no arg has was refused above.
      const arg = definition.argNamed(member.name);
      if (arg === null) continue;
      const main = mainArg !== undefined && mainArg.name === arg.name;
      mainNamed = mainNamed || main;
      bind(member.value.node, { accepts: media(arg.acceptedUrn()), mainOf: main ? index : null });
    }
    if (inMedia === null || mainArg === undefined || mainNamed) return;
    const unnamed = rawUnnamedNodes(wiring);
    if (unnamed.length === 1) {
      bind(unnamed[0], { accepts: inMedia, mainOf: index });
    } else if (mainArg.is_sequence) {
      for (const node of unnamed) bind(node, { accepts: inMedia, mainOf: null });
    }
  });
  return bindings;
}

/**
 * What `node` must be for every step it is bound into: what each accepts it
 * as, and, where it is a step's main member, what that step requires of what
 * it is sent for what its own main output must be. null when nothing binds it,
 * or when none of those is inside every other. Worked out once per node
 * (`need`); a node met again on its own way back is a cycle, which the
 * resolver refuses, and says nothing here.
 */
function nodeNeed(node, bindings, steps, need, visiting) {
  if (need.has(node)) return need.get(node);
  if (visiting.has(node)) return null;
  visiting.add(node);
  const needs = [];
  for (const binding of bindings.get(node) || []) {
    needs.push(binding.accepts);
    if (binding.mainOf === null) continue;
    const step = steps[binding.mainOf];
    for (const target of step.wiring.targets) {
      if (!isMainTarget(step.definition, target)) continue;
      const outNeed = nodeNeed(target.node, bindings, steps, need, visiting);
      if (outNeed === null) continue;
      const required = step.capUrn.requires(outNeed);
      if (required !== null) needs.push(required);
    }
  }
  visiting.delete(node);
  const narrowest = narrowestInsideAll(needs);
  need.set(node, narrowest);
  return narrowest;
}

/**
 * The one of `types` that is inside every other, or null when there are none
 * or no one of them is.
 */
function narrowestInsideAll(types) {
  if (types.length === 0) return null;
  let narrowest = types[0];
  for (const each of types.slice(1)) {
    const narrower = narrowerOf(narrowest, each);
    if (narrower === null) return null;
    if (narrower) narrowest = each;
  }
  return types.every(each => narrowest.conformsTo(each)) ? narrowest : null;
}

/**
 * Whether a target takes an output of the cap that carries the cap's input.
 */
function carriesInput(definition, target) {
  if (target.name === null) return false;
  const output = definition.outputNamed(target.name);
  return output !== null && output.carries !== null;
}

/**
 * Give every node of one strand its media URN. The result does not depend on
 * the order of the wirings: what produces a node and what names it are read
 * first, for every wiring; only then is each wiring asked for the one unnamed
 * machine input its main input can type, against what the first two passes
 * left untyped.
 *
 * A node written in from an included machine comes with the type it held
 * there (`includedMedia`). A step that is a machine (`machines`) gives each
 * node it produces the type of the output that node takes, and each input of
 * this machine it is given BY NAME the type of that input; it has no main
 * input to type an unnamed one by.
 */
function typeNodes(wirings, aliasMap, machines, includedMedia, definitions, strandIndex) {
  const capOf = wiring => {
    const capUrn = aliasMap.get(wiring.capAlias).capUrn;
    const definition = lookupDefinition(urn => definitions.capDefinition(urn), capUrn.toString(),
      () => abstractionError.unknownCap(capUrn.toString()));
    return [capUrn, definition];
  };
  const media = text => mustMedia(text, "a definition's media URNs");
  const voidUrn = media(MEDIA_VOID);
  const mainInputOf = (wiring, capUrn) => {
    let inMedia;
    try {
      inMedia = capUrn.inMediaUrn();
    } catch (error) {
      throw syntaxError.invalidMediaUrn(wiring.capAlias, `in= spec: ${error.message}`, wiring.stepLocation);
    }
    return inMedia.isEquivalent(voidUrn) ? null : inMedia;
  };

  const nodeMedia = new Map();
  for (const wiring of wirings) {
    for (const node of rawNodes(wiring)) {
      if (includedMedia.has(node)) giveMedia(nodeMedia, node, includedMedia.get(node));
    }
  }

  // What produces a node, and — for a node nothing produces — what names it.
  const produced = new Set(wirings.flatMap(wiring => wiring.targets.map(target => target.node)));
  for (const wiring of wirings) {
    const machine = machines.get(wiring.capAlias);
    if (machine !== undefined) {
      for (const target of wiring.targets) {
        // Every target of a machine step was named against its outputs.
        giveMedia(nodeMedia, target.node, machine.output(target.name));
      }
      for (const member of wiring.sources) {
        if (member.name === null || member.value.isConstant) continue;
        const accepts = machine.input(member.name);
        if (accepts === null) {
          throw abstractionError.unknownMachineInput(wiring.position, wiring.capAlias, member.name, machine.inputNames());
        }
        if (!produced.has(member.value.node)) giveMedia(nodeMedia, member.value.node, accepts);
      }
      continue;
    }
    const [capUrn, definition] = capOf(wiring);
    for (const target of wiring.targets) {
      let held;
      if (target.name === null) {
        // The main output: the cap URN's `out=`.
        try {
          held = capUrn.outMediaUrn();
        } catch (error) {
          throw syntaxError.invalidMediaUrn(wiring.capAlias, `out= spec: ${error.message}`, wiring.stepLocation);
        }
      } else {
        const output = definition.outputNamed(target.name);
        if (output === null) {
          throw abstractionError.unknownOutputName(strandIndex, capUrn.toString(), target.name,
            definition.getOutputs().map(each => each.name));
        }
        held = media(output.media_urn);
        if (output.carries !== null) {
          // An output that carries the input holds the input's type.
          const inMedia = mainInputOf(wiring, capUrn);
          if (inMedia !== null) held = inMedia;
        }
      }
      giveMedia(nodeMedia, target.node, held);
    }
    for (const member of wiring.sources) {
      if (member.name === null || member.value.isConstant) continue;
      const arg = definition.argNamed(member.name);
      if (arg === null) {
        throw abstractionError.unknownArgName(strandIndex, capUrn.toString(), member.name,
          definition.args.map(each => each.name));
      }
      // A node some step produces has that output's type; whether it conforms
      // to the arg it is named into is the resolver's to say. The name types
      // an input of the machine, which has no other type.
      if (!produced.has(member.value.node)) giveMedia(nodeMedia, member.value.node, media(arg.acceptedUrn()));
    }
  }

  // What a step's MAIN input says of the unnamed member that feeds it. Where
  // exactly one unnamed member can be it, that member's node is given the type
  // the main input accepts:
  // - a member nothing above gave a URN is an input of the machine whose arg
  //   nothing says: one such member per wiring is the main input, and only
  //   that (UntypedMachineInput otherwise);
  // - failing that, the one unnamed member whose URN is on the main input's
  //   specialization chain is refined to it.
  // Read against what the passes above left, for every wiring, before any of
  // it is applied: the order of the wirings changes nothing.
  const fromMainInput = [];
  for (const wiring of wirings) {
    if (machines.has(wiring.capAlias)) continue;
    const unnamed = rawUnnamedNodes(wiring);
    if (unnamed.length === 0) continue;
    const [capUrn, definition] = capOf(wiring);
    const mainInput = mainInputOf(wiring, capUrn);
    let mainNamed = false;
    if (mainInput !== null) {
      const mainArg = definition.args.find(arg => arg.isMainInput(mainInput));
      if (mainArg !== undefined) mainNamed = wiring.sources.some(member => member.name === mainArg.name);
    }
    const untyped = unnamed.filter(node => !nodeMedia.has(node));
    if (untyped.length === 0) {
      if (mainInput !== null && !mainNamed) {
        const onChain = unnamed.filter(node => nodeMedia.get(node).isComparable(mainInput));
        if (onChain.length === 1) fromMainInput.push([onChain[0], mainInput]);
      }
    } else if (untyped.length === 1 && mainInput !== null && !mainNamed) {
      fromMainInput.push([untyped[0], mainInput]);
    } else {
      throw abstractionError.untypedMachineInput(wiring.position, capUrn.toString(), untyped);
    }
  }
  for (const [node, given] of fromMainInput) giveMedia(nodeMedia, node, given);

  // The machine's text writes no types, so a node is read with the types its
  // steps need (09 §The URN of a node), in two passes that only narrow a node
  // along its chain; a type on no chain with the node's is left, for the
  // binding check to report:
  // - back: what a node must be is what every step it is bound into accepts
  //   there, and where it is a step's main member, what that step requires of
  //   what it is sent for what its own main output must be (CapUrn.requires),
  //   all on one chain. An input of the machine is narrowed to it: a YAML input
  //   converted to JSON for a step that gathers JSON records that are not lists
  //   is a YAML record that is not a list.
  // - forward: a step that passes on or patches what it is sent gives its main
  //   output's node what it gives for what its main member holds, when that is
  //   inside its input; an output that carries the input holds what the main
  //   member holds. Read again until nothing changes, so a chain of such steps
  //   is typed whatever order it is written in.
  const steps = wirings.filter(wiring => !machines.has(wiring.capAlias)).map(wiring => {
    const [capUrn, definition] = capOf(wiring);
    return { wiring, capUrn, definition, inMedia: mainInputOf(wiring, capUrn) };
  });
  const bindings = nodeBindings(wirings, steps, machines, media);
  const need = new Map();
  for (const node of bindings.keys()) nodeNeed(node, bindings, steps, need, new Set());
  for (const [node, must] of need) {
    if (must === null || produced.has(node)) continue;
    const held = nodeMedia.get(node);
    if (held !== undefined && narrowerOf(held, must) === true) nodeMedia.set(node, must);
  }
  for (let round = 0; round <= wirings.length; round += 1) {
    let changed = false;
    for (const { wiring, capUrn, definition, inMedia } of steps) {
      if (mainOutputIsGiven(definition) || inMedia === null) continue;
      const source = mainSource(wiring, definition, inMedia);
      if (source === null) continue;
      const sent = nodeMedia.get(source);
      // A member that is not inside the input is the resolver's to refuse.
      if (sent === undefined || !sent.conformsTo(inMedia)) continue;
      let given;
      try {
        given = capUrn.inferRuntimeOutputMedia(sent);
      } catch (error) {
        throw abstractionError.runtimeMediaInference(strandIndex, capUrn.toString(), sent.toString(), error.message);
      }
      for (const target of wiring.targets) {
        let holds;
        if (isMainTarget(definition, target)) holds = given;
        else if (carriesInput(definition, target)) holds = sent;
        else continue;
        const before = nodeMedia.has(target.node) ? nodeMedia.get(target.node).toString() : null;
        giveMedia(nodeMedia, target.node, holds);
        changed = changed || before !== nodeMedia.get(target.node).toString();
      }
    }
    if (!changed) break;
  }

  // A machine step has no main input: an unnamed member that nothing above
  // gave a type has none to be matched by.
  for (const wiring of wirings) {
    if (!machines.has(wiring.capAlias)) continue;
    const untyped = rawUnnamedNodes(wiring).filter(node => !nodeMedia.has(node));
    if (untyped.length > 0) throw abstractionError.untypedMachineMember(wiring.position, wiring.capAlias, untyped);
  }
  return nodeMedia;
}

/**
 * Whether a target, by the output name it wrote, takes the cap's main output.
 *
 * @param {Cap} definition
 * @param {{name: string|null}} target
 * @returns {boolean}
 */
function isMainTarget(definition, target) {
  if (target.name === null) return true;
  const main = definition.mainOutput();
  return main !== null && main.name === target.name;
}

/**
 * The node feeding a step's main input (`inMedia`): the member that names the
 * main input's arg, or else the one member that names nothing. null when
 * neither says.
 *
 * @returns {string|null}
 */
function mainSource(wiring, definition, inMedia) {
  const mainArg = definition.args.find(arg => arg.isMainInput(inMedia));
  if (mainArg !== undefined) {
    const named = wiring.sources.find(member => member.name === mainArg.name && !member.value.isConstant);
    if (named !== undefined) return named.value.node;
  }
  const unnamed = rawUnnamedNodes(wiring);
  return unnamed.length === 1 ? unnamed[0] : null;
}

/**
 * Write every step that is a machine out as the steps of that machine (09
 * §Machines in step position).
 *
 * A machine step binds like a cap step: a named member to the input of that
 * name, the unnamed members to the inputs left by type — read off the wirings
 * as they were written, before anything is written out. A machine has no main
 * input and no main output: an unnamed member with no type of its own has
 * nothing to be matched by, and an unnamed target takes the one output the
 * other targets leave.
 *
 * The steps written in are the included machine's as IT resolved them: each
 * member under the name of the arg it was bound to, each node holding the type
 * it held there (`includedMedia`). A node inside the included machine becomes
 * a node of this one under a name nothing written can bear (`alias#use/name`);
 * an input becomes what was bound to it; an output becomes the node that takes
 * it, and an output nothing takes is not taken from the step that produces it.
 */
function includeMachines(wirings, aliasMap, machines, includedMedia, definitions) {
  // What each machine step takes, by output name. Its unnamed target is given
  // its name here, so that everything after reads names alone.
  for (const wiring of wirings) {
    const machine = machines.get(wiring.capAlias);
    if (machine === undefined) continue;
    if (!wiring.policy.isDefault()) throw abstractionError.policyOnMachine(wiring.position, wiring.capAlias);
    const taken = new Set();
    for (const target of wiring.targets) {
      if (target.name === null) continue;
      if (machine.output(target.name) === null) {
        throw abstractionError.unknownMachineOutput(wiring.position, wiring.capAlias, target.name, machine.outputNames());
      }
      if (taken.has(target.name)) throw abstractionError.machineOutputTakenTwice(wiring.position, wiring.capAlias, target.name);
      taken.add(target.name);
    }
    for (const target of wiring.targets) {
      if (target.name !== null) continue;
      const left = machine.outputNames().filter(output => !taken.has(output));
      if (left.length !== 1) throw abstractionError.unnamedMachineTarget(wiring.position, wiring.capAlias, left);
      target.name = left[0];
    }
  }

  // The type of every node, as the wirings were written.
  const mediaOf = new Array(wirings.length).fill(null);
  componentsOf(wirings).forEach((memberIndices, strandIndex) => {
    if (!memberIndices.some(index => machines.has(wirings[index].capAlias))) return;
    const nodeMedia = typeNodes(memberIndices.map(index => wirings[index]), aliasMap, machines, includedMedia, definitions, strandIndex);
    for (const index of memberIndices) {
      if (machines.has(wirings[index].capAlias)) mediaOf[index] = nodeMedia;
    }
  });

  // A node a cap produces from a declared output holds what that step gives,
  // a complete thing. Every other node holds a type: the one the text wrote,
  // the main output of an effect=none or effect=patch cap (which says how
  // what it gives follows from what it takes), or an output of a machine step.
  const produced = new Set();
  for (const wiring of wirings) {
    if (machines.has(wiring.capAlias)) continue;
    const capUrn = aliasMap.get(wiring.capAlias).capUrn;
    const definition = lookupDefinition(urn => definitions.capDefinition(urn), capUrn.toString(),
      () => abstractionError.unknownCap(capUrn.toString()));
    const main = definition.mainOutput();
    for (const target of wiring.targets) {
      const isMain = target.name === null || (main !== null && main.name === target.name);
      if (!isMain || mainOutputIsGiven(definition)) produced.add(target.node);
    }
  }

  const uses = new Map();
  const written = [];
  wirings.forEach((wiring, index) => {
    const machine = machines.get(wiring.capAlias);
    if (machine === undefined) {
      written.push(wiring);
      return;
    }
    const nodeMedia = mediaOf[index];
    const alias = wiring.capAlias;
    const position = wiring.position;

    // Named members bind first, each to the input it names.
    const bound = new Map();
    for (const member of wiring.sources) {
      if (member.name === null) continue;
      const accepts = machine.input(member.name);
      if (accepts === null) throw abstractionError.unknownMachineInput(position, alias, member.name, machine.inputNames());
      if (bound.has(member.name)) {
        const count = wiring.sources.filter(other => other.name === member.name).length;
        throw abstractionError.machineInputBinding(position, alias, member.name, count);
      }
      if (!member.value.isConstant) {
        const held = nodeMedia.get(member.value.node);
        if (!sourceFits(held, produced.has(member.value.node), accepts)) {
          throw abstractionError.sourceDoesNotConformToMachineInput(position, alias, member.name, accepts.toString(), held.toString());
        }
      }
      bound.set(member.name, member.value);
    }

    // The unnamed members, to the inputs left, by type alone.
    const unnamed = rawUnnamedNodes(wiring);
    if (unnamed.length > 0) {
      const free = machine.inputs.filter(([name]) => !bound.has(name));
      const sources = unnamed.map(node => nodeMedia.get(node));
      const given = unnamed.map(node => produced.has(node));
      const accepted = free.map(([, media]) => media);
      let pairs;
      try {
        pairs = matchSourcesToArgs(sources, given, accepted, new Array(accepted.length).fill(false), null);
      } catch (failure) {
        if (!(failure instanceof MatchFailure)) throw failure;
        if (!failure.ambiguous) throw abstractionError.unmatchedMachineMember(position, alias, sources[failure.source].toString());
        const members = failure.undecided.map(([at, on]) => new UndecidedMember(
          unnamed[at], sources[at].toString(), on.map(inputAt => free[inputAt][0])));
        throw abstractionError.ambiguousMachineMembers(position, alias, members);
      }
      // Where the matching is unique no two members and no two inputs it
      // paired hold one type — two that did would swap — so each pair names
      // one member and one input.
      const placed = new Array(unnamed.length).fill(false);
      for (const [argUrn, sourceUrn] of pairs) {
        const inputAt = free.findIndex(([name, media]) => !bound.has(name) && media.toString() === argUrn.toString());
        const memberAt = unnamed.findIndex((_, i) => !placed[i] && sources[i].toString() === sourceUrn.toString());
        if (inputAt < 0 || memberAt < 0) throw new Error('the matching pairs every member with an input it was given');
        placed[memberAt] = true;
        bound.set(free[inputAt][0], { isConstant: false, node: unnamed[memberAt], constant: undefined });
      }
    }
    for (const [name] of machine.inputs) {
      if (!bound.has(name)) throw abstractionError.machineInputBinding(position, alias, name, 0);
    }

    // Output name → the node that takes it. Every target was named above.
    const takenBy = new Map(wiring.targets.map(target => [target.name, target.node]));

    // The steps, written in.
    uses.set(alias, (uses.get(alias) || 0) + 1);
    const instance = `${alias}#${uses.get(alias)}`;
    const inside = node => `${instance}/${node}`;
    for (const [name, media] of machine.nodeMedia) {
      if (machine.input(name) === null && !takenBy.has(name)) includedMedia.set(inside(name), media);
    }
    machine.steps.forEach((step, stepIndex) => {
      const stepAlias = `${instance}/${stepIndex}`;
      aliasMap.set(stepAlias, { capUrn: step.capUrn, position });
      const inlined = {
        sources: [],
        capAlias: stepAlias,
        stepLocation: wiring.stepLocation,
        policy: step.policy,
        targets: [],
        position,
        // The step came through this use, and then through whatever uses it
        // had already come through inside the included machine.
        includedAs: [instance, ...step.includedAs],
      };
      for (const [arg, value] of step.members) {
        let given;
        if (value.isConstant) given = { isConstant: true, node: null, constant: value.constant };
        else if (bound.has(value.node)) given = bound.get(value.node);
        else given = { isConstant: false, node: inside(value.node), constant: undefined };
        inlined.sources.push({ name: arg, value: given });
      }
      for (const [output, node] of step.targets) {
        if (takenBy.has(node)) inlined.targets.push({ name: output, node: takenBy.get(node) });
        else if (machine.output(node) === null) inlined.targets.push({ name: output, node: inside(node) });
        // Otherwise an output of the machine that nothing here takes.
      }
      written.push(inlined);
    });
  });
  return written;
}

/**
 * Parse one machine. `including` is every machine whose parse this one is
 * inside of, this one last when it has an id.
 */
function parseProgram(input, definitions, source, id, including) {
  if (input.trim().length === 0) throw syntaxError.empty();

  // Phase 1: the text, read into statements. The text is read whole — the
  // grammar takes whitespace around statements — so that every location is
  // where it stands in what was given.
  const statements = parseSyntax(input);

  // Phase 2: headers and wirings.
  const aliasMap = new Map();
  const machineHeaders = [];
  // Every alias a header declares, in the order written: cap headers and
  // machine headers name steps in one space.
  const declared = [];
  let wirings = [];
  for (const statement of statements) {
    if (statement.kind === SYNTAX_CAP_HEADER) {
      let parsed;
      try {
        parsed = CapUrn.fromString(statement.capUrn);
      } catch (error) {
        throw syntaxError.invalidCapUrn(statement.alias, error.message, statement.capUrnLocation);
      }
      declared.push(statement);
      if (!aliasMap.has(statement.alias)) {
        aliasMap.set(statement.alias, { capUrn: parsed, position: statement.position, location: statement.location, aliasLocation: statement.aliasLocation, capUrnLocation: statement.capUrnLocation });
      }
    } else if (statement.kind === SYNTAX_MACHINE_HEADER) {
      declared.push(statement);
      machineHeaders.push(statement);
    } else {
      const wiring = statement.wiring;
      wirings.push({
        sources: wiring.sources.map(member => ({
          name: member.name,
          location: member.valueLocation,
          value: { isConstant: member.isConstant, node: member.node, constant: member.constant },
        })),
        capAlias: wiring.step,
        stepLocation: wiring.stepLocation,
        policy: wiring.policy,
        targets: wiring.targets.map(target => ({ name: target.name, node: target.node, location: target.valueLocation })),
        position: statement.position,
        includedAs: [],
      });
    }
  }

  // Phase 3: no alias is declared twice.
  const firstDeclared = new Map();
  for (const statement of declared) {
    if (firstDeclared.has(statement.alias)) {
      throw syntaxError.duplicateAlias(statement.alias, firstDeclared.get(statement.alias), statement.aliasLocation);
    }
    firstDeclared.set(statement.alias, statement.position);
  }
  if (wirings.length === 0 && declared.length > 0) throw syntaxError.noEdges(declared[declared.length - 1].location);
  if (wirings.length === 0) throw syntaxError.empty();

  // Phase 3a: the machines the machine headers name, each resolved on its own
  // before anything here is. A machine is what it is alone: where it is
  // included changes nothing about it.
  const machines = new Map();
  for (const header of machineHeaders) {
    let loaded;
    try {
      loaded = source.load(header.reference, id);
    } catch (error) {
      if (!(error instanceof MachineSourceError)) throw error;
      if (error.noSource) throw syntaxError.machineReferenceWithoutSource(header.alias, header.reference, header.referenceLocation);
      throw abstractionError.unknownMachineReference(header.alias, header.reference, error.details);
    }
    const at = including.indexOf(loaded.id);
    if (at >= 0) throw abstractionError.cyclicMachineReference([...including.slice(at), loaded.id]);
    including.push(loaded.id);
    let parsed;
    try {
      parsed = parseProgram(loaded.notation, definitions, source, loaded.id, including);
    } catch (error) {
      // A circle is one fact about the whole, said once: it is not a defect
      // of each machine on the way round.
      if (error instanceof MachineAbstractionError && error.code === MachineAbstractionErrorCodes.CYCLIC_MACHINE_REFERENCE) throw error;
      if (error instanceof MachineSyntaxError || error instanceof MachineAbstractionError) {
        throw abstractionError.invalidIncludedMachine(header.alias, header.reference, error);
      }
      throw error;
    } finally {
      including.pop();
    }
    machines.set(header.alias, includedMachineOf(parsed.machine, parsed.nodeNames));
  }

  // Phase 3b: a step name no header defines is taken to be a fabric cap alias
  // and resolved through the definitions — before it is declared undefined.
  // An alias that points at a media URN in step position is a hard error; a
  // name that resolves to nothing is left for the undefined-alias error.
  const seenUnresolved = new Set();
  for (const wiring of wirings) {
    const name = wiring.capAlias;
    if (aliasMap.has(name) || machines.has(name) || seenUnresolved.has(name)) continue;
    seenUnresolved.add(name);
    // No alias by this name → the undefined-alias error. An alias the
    // registry has and could not give is reported as what kept it.
    let target = null;
    if (typeof definitions.aliasTarget === 'function') {
      try {
        target = definitions.aliasTarget(name);
      } catch (error) {
        if (error instanceof FabricRegistryError) throw abstractionError.definitionUnavailable(name, error);
        throw error;
      }
    }
    if (target === null || target === undefined) continue;
    let resolved;
    try {
      resolved = CapUrn.fromString(target);
    } catch (_) {
      throw syntaxError.aliasNotACap(name, target, wiring.stepLocation);
    }
    // A synthetic position past every real statement.
    aliasMap.set(name, { capUrn: resolved, position: declared.length + wirings.length + aliasMap.size, location: null, aliasLocation: null, capUrnLocation: null, fromFabric: true });
  }

  // Phase 4: every step is defined, and no node bears a step's name.
  const isStep = name => aliasMap.has(name) || machines.has(name);
  for (const wiring of wirings) {
    if (!isStep(wiring.capAlias)) throw syntaxError.undefinedAlias(wiring.capAlias, wiring.stepLocation);
    for (const member of wiring.sources) {
      if (!member.value.isConstant && isStep(member.value.node)) {
        throw syntaxError.nodeAliasCollision(member.value.node, member.value.node, member.location);
      }
    }
    for (const target of wiring.targets) {
      if (isStep(target.node)) throw syntaxError.nodeAliasCollision(target.node, target.node, target.location);
    }
  }

  // Phase 4a: every step that is a machine is written out as the steps of
  // that machine. From here on the wirings are of caps alone.
  const includedMedia = new Map();
  if (wirings.some(wiring => machines.has(wiring.capAlias))) {
    wirings = includeMachines(wirings, aliasMap, machines, includedMedia, definitions);
  }
  const noMachines = new Map();

  // Phase 5 and 6: connected components, in the order each first appears;
  // per component, node typing, numbering and resolution. Node ids are given
  // in the order node names are met, walking the wirings as written. Two
  // distinct node names that share a media URN stay two nodes.
  const strands = [];
  const nodeNames = [];
  const nodeMediaByName = new Map();
  componentsOf(wirings).forEach((memberIndices, strandIndex) => {
    const members = memberIndices.map(index => wirings[index]);
    const nodeMedia = typeNodes(members, aliasMap, noMachines, includedMedia, definitions, strandIndex);
    const nodes = [];
    const nameToId = new Map();
    const intern = name => {
      if (nameToId.has(name)) return nameToId.get(name);
      if (!nodeMedia.has(name)) throw new Error(`every node of the strand was given its URN: ${name}`);
      const nodeId = nodes.length;
      nodes.push(nodeMedia.get(name));
      nameToId.set(name, nodeId);
      return nodeId;
    };
    const preInterned = members.map(wiring => {
      const pre = {
        // Notation has no resolved-strand step to inherit an identity from:
        // each wiring's step is given its own.
        tokenId: mintStepToken(),
        capUrn: aliasMap.get(wiring.capAlias).capUrn,
        namedSources: [],
        sourceNodeIds: [],
        targets: [],
        policy: wiring.policy,
        includedAs: [...wiring.includedAs],
      };
      for (const member of wiring.sources) {
        if (member.name !== null && member.value.isConstant) {
          pre.namedSources.push([member.name, BindingSource.ofConstant(member.value.constant)]);
        } else if (member.name !== null) {
          pre.namedSources.push([member.name, BindingSource.ofNode(intern(member.value.node))]);
        } else if (member.value.isConstant) {
          throw new Error('the syntax refuses a constant that names no arg');
        } else {
          pre.sourceNodeIds.push(intern(member.value.node));
        }
      }
      for (const target of wiring.targets) pre.targets.push({ node: intern(target.node), name: target.name });
      return pre;
    });
    const namesById = new Array(nodes.length).fill('');
    for (const [name, nodeId] of nameToId) namesById[nodeId] = name;
    strands.push(resolveNamedWirings(nodes, namesById, preInterned, definitions, strandIndex));
    nodeNames.push(nameToId);
    for (const [name, nodeId] of nameToId) nodeMediaByName.set(name, nodes[nodeId]);
  });
  return { machine: new Machine(strands), nodeNames, statements, aliasMap, machines, nodeMedia: nodeMediaByName };
}

/**
 * Parse machine notation into a Machine.
 *
 * @param {string} input - Machine notation
 * @param {MachineDefinitions} definitions - Where the caps the machine names,
 *   and the media its constants are held to, are defined
 * @param {Object} [options]
 * @param {MachineSource} [options.source] - Where the machines its machine
 *   headers name come from; without one, a machine header is refused
 * @param {string} [options.id] - What the source knows this machine by: the
 *   references it writes are resolved relative to it, and an inclusion of it
 *   from inside is a circle
 * @returns {Machine}
 * @throws {MachineSyntaxError|MachineAbstractionError}
 */
function parseMachine(input, definitions, options = {}) {
  return parseMachineWithAST(input, definitions, options).machine;
}

/**
 * The machine a path of the cap fabric is: one strand, each edge a step whose
 * main input is fed by the step before it. A path carries the definitions of
 * its caps, so they are what it is read against. The counterpart of the
 * reference's `Machine::from_strand`: what a planner found becomes notation,
 * and runs as notation does.
 *
 * @param {CapFabEdge[]} path
 * @returns {Machine}
 * @throws {Error} on an empty path or an edge without its cap
 * @throws {MachineAbstractionError} when the caps do not chain
 */
function machineFromCapPath(path) {
  if (!Array.isArray(path) || path.length === 0) {
    throw new Error('a path of the cap fabric has at least one edge');
  }
  path.forEach((edge, index) => {
    if (!(edge instanceof CapFabEdge) || !(edge.cap instanceof Cap)) {
      throw new Error(`path edge ${index} is not a cap fabric edge carrying its cap`);
    }
  });
  const headers = path.map((edge, index) => `[step_${index} ${edge.cap.urn.toString()}]`).join('');
  const wirings = path.map((_, index) => `[n${index} -> step_${index} -> n${index + 1}]`).join('');
  return parseMachine(headers + wirings, new CapDefinitions().addCaps(path.map(edge => edge.cap)));
}

/**
 * Parse machine notation and keep what was read on the way: the statements
 * with every part's location (for editor support), the alias map, the names
 * the text gave each strand's nodes (`nodeNames[i]` maps a name of strand `i`
 * to its node id — a host addresses a machine's inputs and outputs by them)
 * and each node's media by name.
 *
 * What comes back is the inlined whole: every step of every included machine
 * is a step of this one, and no reference is left.
 *
 * @param {string} input
 * @param {MachineDefinitions} definitions
 * @param {Object} [options] - `source` and `id`, as for parseMachine
 * @returns {{ machine: Machine, statements: Object[], aliasMap: Map, nodeNames: Array<Map<string, number>>, nodeMedia: Map<string, MediaUrn> }}
 * @throws {MachineSyntaxError|MachineAbstractionError}
 */
function parseMachineWithAST(input, definitions, options = {}) {
  if (definitions === null || definitions === undefined || typeof definitions.capDefinition !== 'function') {
    throw new Error('parsing a machine takes the definitions of the caps it names');
  }
  const source = options.source || new NoMachineSource();
  const id = options.id !== undefined ? options.id : null;
  const result = parseProgram(input, definitions, source, id, id === null ? [] : [id]);
  return {
    machine: result.machine,
    statements: result.statements,
    aliasMap: result.aliasMap,
    nodeNames: result.nodeNames,
    nodeMedia: result.nodeMedia,
  };
}

// ============================================================================
// The canonical text of a Machine.
//
// The serializer walks the strands in declaration order and emits one notation
// document covering all of them. Two strictly-equivalent Machines produce
// byte-identical notation, because both the canonical edge order within each
// strand and the allocation of step and node names are deterministic functions
// of the resolved structure.
//
// All headers come first, then all wirings. Steps are named `edge_<n>` in the
// order of the walk across all strands; nodes are named `n<n>` in the order the
// walk first meets them. Strand boundaries are unmarked: the parser recovers
// them from shared node names, and each strand's node names are a range of its
// own.
// ============================================================================

/** Each statement wrapped in `[...]`: the canonical, single-line form used as a stable identifier. */
const NOTATION_FORMAT_BRACKETED = 'bracketed';
/** One statement per line, no brackets. */
const NOTATION_FORMAT_LINE_BASED = 'line-based';

/**
 * Name every step and node of the machine. With `aliases` (anything with
 * `displayAliasForUrn(capUrn)`: CapDefinitions, FabricRegistryClient), a cap
 * that has a display alias is written by it.
 */
function serializationPlan(machine, aliases) {
  const plans = [];
  let nextAlias = 0;
  let nextNode = 0;
  for (const strand of machine.strands()) {
    const plan = { edgeTokens: [], needsHeader: [], nodeNames: new Array(strand.nodes().length).fill('') };
    for (const edge of strand.edges()) {
      let token = `edge_${nextAlias}`;
      let needsHeader = true;
      if (aliases !== null) {
        const alias = aliases.displayAliasForUrn(edge.capUrn.toString());
        if (alias !== null && alias !== undefined) {
          token = alias;
          needsHeader = false;
        }
      }
      plan.edgeTokens.push(token);
      plan.needsHeader.push(needsHeader);
      nextAlias += 1;
    }
    // Nodes are named in the order the canonical edge walk first meets them:
    // each edge's sources in assignment order, then its outputs. The name of a
    // node is then a property of the machine, not of the order its nodes
    // happened to be allocated in.
    const named = new Array(strand.nodes().length).fill(false);
    for (const edge of strand.edges()) {
      for (const node of [...edge.sourceNodes(), ...edge.outputNodes()]) {
        if (!named[node]) {
          plan.nodeNames[node] = `n${nextNode}`;
          named[node] = true;
          nextNode += 1;
        }
      }
    }
    named.forEach((isNamed, node) => {
      if (!isNamed) throw new Error(`every node of a strand is a source or an output of an edge: node ${node} is neither`);
    });
    plans.push(plan);
  }
  return plans;
}

/**
 * One wiring statement for an edge, without brackets. Every binding is written
 * under its arg's name and every taken output under its output's name, in the
 * canonical (URN-sorted) order of the edge: nothing is left for a reader to
 * match by type. A gather writes its arg's name once per member, in item
 * order. The per-item map is not written: it is derived from cardinality.
 */
function formatWiring(edge, token, plan) {
  const members = edge.assignment.map(binding => binding.source.isConstant
    ? `${binding.argName}=${constantText(binding.source.constant)}`
    : `${binding.argName}=${plan.nodeNames[binding.source.node]}`);
  const targets = edge.outputs.map(output => `${output.outputName}=${plan.nodeNames[output.node]}`);
  return `(${members.join(', ')}) -> ${token}${edge.policy.toNotation()} -> (${targets.join(', ')})`;
}

/** Every statement between `opening` and `closing`, joined by `between`. */
function emitNotation(machine, plans, opening, closing, between) {
  if (machine.isEmpty()) return '';
  const statements = [];
  // Headers across all strands, only for a step written as a synthetic `edge_N`.
  machine.strands().forEach((strand, s) => {
    strand.edges().forEach((edge, index) => {
      if (plans[s].needsHeader[index]) statements.push(`${opening}${plans[s].edgeTokens[index]} ${edge.capUrn}${closing}`);
    });
  });
  // Wirings across all strands, in canonical edge order.
  machine.strands().forEach((strand, s) => {
    strand.edges().forEach((edge, index) => {
      statements.push(opening + formatWiring(edge, plans[s].edgeTokens[index], plans[s]) + closing);
    });
  });
  return statements.join(between);
}

function emitFormatted(machine, plans, format) {
  if (format === NOTATION_FORMAT_BRACKETED) return emitNotation(machine, plans, '[', ']', '');
  if (format === NOTATION_FORMAT_LINE_BASED) return emitNotation(machine, plans, '', '', '\n');
  throw new Error(`unknown notation format '${format}': it is '${NOTATION_FORMAT_BRACKETED}' or '${NOTATION_FORMAT_LINE_BASED}'`);
}

/** Canonical one-line bracketed notation. Caps are written by their canonical URN. */
Machine.prototype.toMachineNotation = function toMachineNotation() {
  return emitFormatted(this, serializationPlan(this, null), NOTATION_FORMAT_BRACKETED);
};

/** One statement per line, each wrapped in `[...]`: the canonical statements, with newlines between them. */
Machine.prototype.toMachineNotationMultiline = function toMachineNotationMultiline() {
  return emitNotation(this, serializationPlan(this, null), '[', ']', '\n');
};

/** Notation in the given format, caps written by their canonical URN. */
Machine.prototype.toMachineNotationFormatted = function toMachineNotationFormatted(format) {
  return emitFormatted(this, serializationPlan(this, null), format);
};

/**
 * Notation writing each cap by its display alias (shortest name, ties
 * alphabetical) when one exists, and by a header otherwise. An aliased cap is
 * written in step position with no header; the parser resolves the alias back
 * to its URN, so the form round-trips.
 * @param {{displayAliasForUrn: function(string): (string|null)}} aliases
 * @param {string} [format]
 */
Machine.prototype.toMachineNotationAliased = function toMachineNotationAliased(aliases, format = NOTATION_FORMAT_BRACKETED) {
  if (aliases === null || aliases === undefined || typeof aliases.displayAliasForUrn !== 'function') {
    throw new Error('writing a machine by its aliases takes something that knows them');
  }
  return emitFormatted(this, serializationPlan(this, aliases), format);
};

/**
 * The payload a graph view draws from (cap-fab-renderer's machine mode):
 *
 *     {"strands":[{"nodes":[{"id","urn","title"}],
 *                  "edges":[{"alias","cap_urn","title","is_loop","retry","on_error","included_as",
 *                            "assignment":[{"cap_arg_media_urn","arg_name","source_node"|"constant"}],
 *                            "outputs":[{"output_media_urn","output_name","node"}]}],
 *                  "input_anchor_nodes":[...],"output_anchor_nodes":[...]}]}
 *
 * Node names are those of the canonical notation, so a notation string and its
 * render payload share node identities; each step is its canonical `edge_N`.
 * Each node carries the title of its media definitions (the title of the
 * definition of each shape of its URN, joined by " or ") and each step the
 * title of its cap definition: one that is not at hand is refused, since a title is
 * never made up from a URN. A constant is written as its JSON text, so a whole
 * number past 2^53 keeps every digit.
 * @param {MachineDefinitions} definitions
 * @returns {string}
 * @throws {MachineAbstractionError} UncachedMediaDef, UncachedCap
 */
Machine.prototype.toRenderPayloadJson = function toRenderPayloadJson(definitions) {
  if (definitions === null || definitions === undefined || typeof definitions.mediaDefinition !== 'function') {
    throw new Error('a render payload takes the definitions its titles come from');
  }
  if (this.isEmpty()) return '{"strands":[]}';
  const plans = serializationPlan(this, null);
  // A node is titled as a cap side is: by the title of each definition its
  // URN resolves to.
  const mediaTitle = urn => {
    const found = lookupDefinition(u => mediaShapeDefinitions(definitions, u), urn, () => abstractionError.uncachedMediaDef(urn));
    if (found.some(definition => typeof definition.title !== 'string')) throw abstractionError.uncachedMediaDef(urn);
    return titleOfShapes(found);
  };
  const capDefinition = urn => {
    const found = lookupDefinition(u => definitions.capDefinition(u), urn, () => abstractionError.uncachedCap(urn));
    if (typeof found.title !== 'string') throw abstractionError.uncachedCap(urn);
    return found;
  };
  const text = value => JSON.stringify(value);
  const listed = items => `[${items.join(',')}]`;
  const strands = this.strands().map((strand, s) => {
    const plan = plans[s];
    const nodes = strand.nodes().map((urn, id) =>
      `{"id":${text(plan.nodeNames[id])},"urn":${text(urn.toString())},"title":${text(mediaTitle(urn.toString()))}}`);
    const edges = strand.edges().map((edge, index) => {
      const definition = capDefinition(edge.capUrn.toString());
      // A binding and an output carry the name the resolver read from this
      // same definition, where a name is unique: the definition's main arg
      // and main output are found by it.
      const mainArg = definition.mainInputArg();
      const mainOutput = definition.mainOutput();
      const assignment = edge.assignment.map(binding => {
        const fed = binding.source.isConstant
          ? `"constant":${constantText(binding.source.constant)}`
          : `"source_node":${text(plan.nodeNames[binding.source.node])}`;
        const main = mainArg !== null && mainArg.name === binding.argName;
        return `{"cap_arg_media_urn":${text(binding.capArgMediaUrn.toString())},"arg_name":${text(binding.argName)},"is_main_input":${main},${fed}}`;
      });
      const outputs = edge.outputs.map(output => {
        const main = mainOutput !== null && mainOutput.name === output.outputName;
        return `{"output_media_urn":${text(output.outputMediaUrn.toString())},"output_name":${text(output.outputName)},"is_main_output":${main},"node":${text(plan.nodeNames[output.node])}}`;
      });
      return `{"alias":${text(plan.edgeTokens[index])},"cap_urn":${text(edge.capUrn.toString())}` +
        `,"title":${text(definition.title)}` +
        `,"is_loop":${edge.isLoop ? 'true' : 'false'},"retry":${edge.policy.retry},"on_error":${text(edge.policy.onError)}` +
        // The machine steps the step was included through, outermost first:
        // what a view groups the steps of an included machine by.
        `,"included_as":${listed(edge.includedAs.map(text))}` +
        `,"assignment":${listed(assignment)},"outputs":${listed(outputs)}}`;
    });
    return `{"nodes":${listed(nodes)},"edges":${listed(edges)}` +
      `,"input_anchor_nodes":${listed(strand.inputAnchorIds().map(id => text(plan.nodeNames[id])))}` +
      `,"output_anchor_nodes":${listed(strand.outputAnchorIds().map(id => text(plan.nodeNames[id])))}}`;
  });
  return `{"strands":${listed(strands)}}`;
};

/**
 * A Mermaid flowchart of the machine, for a view that draws one. Every data
 * node is a rounded box labelled with its canonical name and media URN (an
 * input or output of the machine a stadium), every step a box of its own
 * labelled with its alias, every constant a box with its text. An edge into a
 * step is labelled with the arg it binds, an edge out of one with the output
 * it takes; the edges of a step that runs once per item are dotted.
 * @param {{displayAliasForUrn: function(string): (string|null)}|null} [aliases]
 * @returns {string}
 */
Machine.prototype.toMermaid = function toMermaid(aliases = null) {
  if (this.isEmpty()) return 'flowchart LR\n  empty["(empty machine)"]';
  const plans = serializationPlan(this, aliases);
  // Mermaid reads a quoted label up to the next quote; one inside is written
  // as its entity.
  const label = text => `"${text.replace(/"/g, '#quot;')}"`;
  const lines = ['flowchart LR'];
  let stepNumber = 0;
  let constantNumber = 0;
  this.strands().forEach((strand, s) => {
    const plan = plans[s];
    const anchors = new Set([...strand.inputAnchorIds(), ...strand.outputAnchorIds()]);
    strand.nodes().forEach((urn, id) => {
      const text = label(`${plan.nodeNames[id]}: ${urn}`);
      lines.push(anchors.has(id) ? `  ${plan.nodeNames[id]}([${text}])` : `  ${plan.nodeNames[id]}(${text})`);
    });
    strand.edges().forEach((edge, index) => {
      const step = `s${stepNumber}`;
      stepNumber += 1;
      lines.push(`  ${step}[${label(plan.edgeTokens[index] + edge.policy.toNotation())}]`);
      const arrow = edge.isLoop ? '-.' : '--';
      const head = edge.isLoop ? '.->' : '-->';
      for (const binding of edge.assignment) {
        let from;
        if (binding.source.isConstant) {
          from = `k${constantNumber}`;
          constantNumber += 1;
          lines.push(`  ${from}[/${label(constantText(binding.source.constant))}/]`);
        } else {
          from = plan.nodeNames[binding.source.node];
        }
        lines.push(`  ${from} ${arrow} ${label(binding.argName)} ${head} ${step}`);
      }
      for (const output of edge.outputs) {
        lines.push(`  ${step} ${arrow} ${label(output.outputName)} ${head} ${plan.nodeNames[output.node]}`);
      }
    });
  });
  return lines.join('\n');
};

// ============================================================================
// The fabric registry: versioned definitions of caps, media, aliases and dims
// ============================================================================

/**
 * SHA-256 hex digest of `s` UTF-8 bytes.
 *
 * Registry object keys are derived from canonical URN strings and alias names
 * this way, so the URL surface is colon/quote/semicolon-free. Every capdag
 * implementation uses this same algorithm, so a URN's key is identical across
 * languages. `crypto.subtle` is on `globalThis` in browsers and in every Node
 * this package supports.
 */
async function sha256Hex(s) {
  const utf8 = new TextEncoder().encode(s);
  const buf = await globalThis.crypto.subtle.digest('SHA-256', utf8);
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}

const FabricRegistryErrorCodes = Object.freeze({
  /**
   * The registry's answer is that it does not hold the definition: the pinned
   * manifest does not name it, or the registry answered 404 (or 410) for it.
   * Nothing else is reported as a missing definition.
   */
  NOT_FOUND: 'NotFound',
  /**
   * A fetch brought back no body: the registry refused it, or did not answer.
   * The error carries `what`, `url`, `manifestVersion` and `cause` (`status`,
   * with `httpStatus`; `timed_out`; or `transport`, with `detail`).
   */
  FETCH_FAILED: 'FetchFailed',
  /**
   * The pinned manifest names the definition, it is not held, and it has not
   * been fetched. Only a synchronous lookup, which never fetches, says this.
   */
  PENDING: 'Pending',
  /** What the registry served is not the object it was asked for. */
  PARSE: 'Parse',
  /** What the registry served breaks a definition rule. */
  VALIDATION: 'Validation',
  /** The registry's charter could not be had, or was refused: nothing it serves is used. */
  CHARTER: 'Charter',
  /**
   * The fabric's file media types could not all be loaded, or the pinned
   * manifest names a media definition by something that is no media URN.
   * Raised by `fileMediaForExtension`; a failure to load carries `failures`,
   * one `<media URN>: <why>` line for each file type that could not be had.
   */
  FILE_TYPES: 'FileTypes',
});

/** Why the fabric registry did not give a definition. */
class FabricRegistryError extends Error {
  /**
   * @param {string} code - One of FabricRegistryErrorCodes
   * @param {string} message
   * @param {Object} [fields] - What the error is about, by name
   */
  constructor(code, message, fields = {}) {
    super(message);
    this.name = 'FabricRegistryError';
    this.code = code;
    Object.assign(this, fields);
  }
}

/** Why a fetch from the registry brought back no body. */
const FetchCause = Object.freeze({
  /** The registry answered with a status that is neither a success nor 404/410. */
  STATUS: 'status',
  /** The registry did not answer in time. */
  TIMED_OUT: 'timed_out',
  /** The request could not be made or its answer could not be read. */
  TRANSPORT: 'transport',
});

/**
 * A fetch of `what` at `url`, made for fabric manifest `manifestVersion`, that
 * brought back no body — said as itself, never as a missing definition.
 */
function fetchFailed(what, url, manifestVersion, cause, { httpStatus = null, detail = null } = {}) {
  let message;
  if (cause === FetchCause.STATUS) {
    message = `the registry refused the fetch of ${what} for fabric manifest v${manifestVersion}: HTTP ${httpStatus} from ${url}`;
  } else if (cause === FetchCause.TIMED_OUT) {
    message = `the registry did not answer the fetch of ${what} for fabric manifest v${manifestVersion}: the request to ${url} timed out`;
  } else {
    message = `the fetch of ${what} for fabric manifest v${manifestVersion} from ${url} failed: ${detail}`;
  }
  return new FabricRegistryError(FabricRegistryErrorCodes.FETCH_FAILED, message,
    { what, url, manifestVersion, cause, httpStatus, detail });
}

const isPositiveWhole = value => Number.isInteger(value) && value >= 1;

/** How many definitions `loadAll` fetches at once. */
const LOAD_ALL_AT_ONCE = 16;

/**
 * An extension's file media definitions in the structural order of their URNs
 * (`MediaUrn.structuralCmp`), each kept once up to equivalence: the order a
 * file's candidates are judged in, so which of two equally specific types a
 * host that cannot ask takes is decided by what their URNs say, never by how
 * they are spelled. A definition whose URN does not parse is a PARSE error
 * naming it.
 * @param {MediaDef[]} defs
 * @returns {MediaDef[]}
 */
function inStructuralOrder(defs) {
  const parsed = defs.map(def => {
    try {
      return { urn: MediaUrn.fromString(def.mediaUrn), def };
    } catch (error) {
      throw new FabricRegistryError(FabricRegistryErrorCodes.PARSE,
        `the media definition '${def.mediaUrn}' is not a media URN: ${error.message}`);
    }
  });
  parsed.sort((a, b) => a.urn.structuralCmp(b.urn));
  const kept = [];
  for (const each of parsed) {
    if (kept.length === 0 || !kept[kept.length - 1].urn.isEquivalent(each.urn)) kept.push(each);
  }
  return kept.map(each => each.def);
}

/** How many file media definitions `fileMediaForExtension` fetches at once. */
const FILE_MEDIA_FETCHES_AT_ONCE = 16;

/**
 * The media definitions of `manifest` that are file types: those whose URN
 * carries the `ext=` file-type tag, each as `[canonical media URN, defver]`,
 * in URN order. A definition without the tag is content, never a file type,
 * whatever extensions it lists. A manifest entry that is no media URN is a
 * FILE_TYPES error naming the manifest version and the entry.
 */
function fileTypesOf(manifest) {
  const fileTypes = [];
  for (const [urn, defver] of Object.entries(manifest.media)) {
    let parsed;
    try {
      parsed = MediaUrn.fromString(urn);
    } catch (error) {
      throw new FabricRegistryError(FabricRegistryErrorCodes.FILE_TYPES,
        `manifest v${manifest.version} names '${urn}' as a media definition, and it is no media URN: ${error.message}`,
        { manifestVersion: manifest.version, entry: urn });
    }
    if (parsed.getTag('ext') !== undefined) fileTypes.push([parsed.toString(), defver]);
  }
  return fileTypes.sort(([a], [b]) => compareCodePoints(a, b));
}

/**
 * Read a manifest as the registry serves it, refusing one that is not whole:
 * `version` and `previous` are whole numbers, and `caps`, `media`, `aliases`
 * and `dims` map each name to a positive per-definition version.
 */
function manifestFromJSON(obj, expectedVersion) {
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new FabricRegistryError(FabricRegistryErrorCodes.PARSE, `manifest v${expectedVersion} is not an object`);
  }
  if (!isPositiveWhole(obj.version) || !Number.isInteger(obj.previous) || obj.previous < 0) {
    throw new FabricRegistryError(FabricRegistryErrorCodes.PARSE,
      `manifest v${expectedVersion} does not say its version and the one before it`);
  }
  if (obj.version !== expectedVersion) {
    throw new FabricRegistryError(FabricRegistryErrorCodes.PARSE,
      `manifest fetched as v${expectedVersion} reports version ${obj.version}`);
  }
  for (const section of ['caps', 'media', 'aliases', 'dims']) {
    const held = obj[section];
    if (held === null || typeof held !== 'object' || Array.isArray(held)) {
      throw new FabricRegistryError(FabricRegistryErrorCodes.PARSE, `manifest v${expectedVersion} has no '${section}' map`);
    }
    for (const [name, defver] of Object.entries(held)) {
      if (!isPositiveWhole(defver)) {
        throw new FabricRegistryError(FabricRegistryErrorCodes.PARSE,
          `manifest v${expectedVersion} pins '${name}' at ${JSON.stringify(defver)}, which is no definition version`);
      }
    }
  }
  return new Manifest(obj.version, obj.previous, { ...obj.caps }, { ...obj.media }, { ...obj.aliases }, { ...obj.dims });
}

/**
 * Read a media definition as the registry serves it: `urn`, `media_type` and
 * `title` are strings, `version` the per-definition version the manifest pins.
 */
function mediaDefFromStored(obj, expectedUrn, expectedVersion) {
  const refused = what => new FabricRegistryError(FabricRegistryErrorCodes.PARSE,
    `the registry's media definition of '${expectedUrn}' ${what}`);
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) throw refused('is not an object');
  for (const key of ['urn', 'media_type', 'title']) {
    if (typeof obj[key] !== 'string' || obj[key].length === 0) throw refused(`has no '${key}'`);
  }
  if (MediaUrn.fromString(obj.urn).toString() !== expectedUrn) {
    throw new FabricRegistryError(FabricRegistryErrorCodes.PARSE,
      `media def object URN '${obj.urn}' does not match requested URN '${expectedUrn}'`);
  }
  if (obj.version !== expectedVersion) {
    throw new FabricRegistryError(FabricRegistryErrorCodes.PARSE,
      `media def '${expectedUrn}' object reports version ${JSON.stringify(obj.version)} but manifest pins defver ${expectedVersion}`);
  }
  if (obj.extensions !== undefined && !(Array.isArray(obj.extensions) && obj.extensions.every(ext => typeof ext === 'string'))) {
    throw refused("has 'extensions' that are not a list of strings");
  }
  let dims;
  try {
    dims = dimRefsFromJSON(obj.dims, `media def '${expectedUrn}'`);
  } catch (error) {
    throw refused(`has dims this capdag cannot hold: ${error.message}`);
  }
  const def = new MediaDef(obj.media_type, obj.profile_uri || null, obj.schema === undefined ? null : obj.schema,
    obj.title, obj.description || null, expectedUrn, obj.validation || null, obj.metadata || null,
    obj.extensions || [], typeof obj.documentation === 'string' && obj.documentation.length > 0 ? obj.documentation : null,
    dims);
  def.version = obj.version;
  return def;
}

/**
 * Read a cap definition as the registry serves it and hold it to the
 * definition rules before anything caches it: a definition is held to them by
 * the side that receives it as well as the side that sends it.
 */
function capFromStored(obj, expectedUrn, expectedVersion) {
  let cap;
  try {
    cap = Cap.fromJSON(obj);
  } catch (error) {
    throw new FabricRegistryError(FabricRegistryErrorCodes.PARSE,
      `the registry's definition of cap '${expectedUrn}' does not parse: ${error.message}`);
  }
  if (cap.urn.toString() !== expectedUrn) {
    throw new FabricRegistryError(FabricRegistryErrorCodes.PARSE,
      `cap object URN '${cap.urn}' does not match requested URN '${expectedUrn}'`);
  }
  if (cap.version !== expectedVersion) {
    throw new FabricRegistryError(FabricRegistryErrorCodes.PARSE,
      `cap '${expectedUrn}' object reports version ${cap.version} but manifest pins defver ${expectedVersion}`);
  }
  try {
    validateCapDefinition(cap);
  } catch (error) {
    throw new FabricRegistryError(FabricRegistryErrorCodes.VALIDATION,
      `the registry's definition of cap '${expectedUrn}' breaks a definition rule: ${error.message}`);
  }
  return cap;
}

/**
 * A dim body as a registry served it, for the dim `name` at `defver`: parsed
 * (unknown fields refused), named and versioned as requested, and holding
 * (`StoredDim.validate`).
 * @returns {StoredDim}
 */
function checkedDim(obj, name, defver) {
  let dim;
  try {
    dim = StoredDim.fromJSON(obj);
  } catch (error) {
    throw new FabricRegistryError(FabricRegistryErrorCodes.PARSE, `Failed to parse dim '${name}': ${error.message}`);
  }
  if (dim.name !== name) {
    throw new FabricRegistryError(FabricRegistryErrorCodes.PARSE,
      `dim object name '${dim.name}' does not match requested name '${name}'`);
  }
  if (dim.version !== defver) {
    throw new FabricRegistryError(FabricRegistryErrorCodes.PARSE,
      `dim '${dim.name}' object reports version ${dim.version} but manifest pins defver ${defver}`);
  }
  try {
    dim.validate();
  } catch (error) {
    throw new FabricRegistryError(FabricRegistryErrorCodes.VALIDATION, error.message);
  }
  return dim;
}

/**
 * The key the registry holds a media definition under: the canonical text of
 * the URN's `referenceBase`. A published definition writes no tag that lets
 * its key be absent, so it is its own key. A reference's base is what its
 * shapes are cut from, not a definition: a reference is looked up by each
 * shape of its base (`splits`, `shapeDefinitions`), each its own key, and a
 * base naming a set of values (`media:enc=utf8;text=prose|pip-requirements`)
 * is the key of no definition.
 * @param {string} urn
 * @returns {string}
 */
function mediaDefinitionKey(urn) {
  return MediaUrn.fromString(urn).referenceBase().toString();
}

/**
 * A client of the fabric registry, pinned to one manifest version.
 *
 * The manifest names every cap URN, media URN, alias and dim of its snapshot
 * with the version of each definition; each definition is one object at
 * the charter's `definition` location — `<anchor>/{caps,media,aliases,dims}/<sha256
 * of its canonical name>/<version>.json` in the publisher's layout.
 * Nothing outside the pinned manifest is fetched: a URN it does not name is
 * not found, never read from another snapshot.
 *
 * Fetches are asynchronous; what they bring is held in memory and read
 * synchronously, which makes a client one of the definitions a machine is
 * parsed against (`capDefinition`, `mediaDefinition`, `aliasTarget`) and the
 * alias source a machine is written with (`displayAliasForUrn`). A cap is
 * cached only once every media URN it names is: a cap whose media cannot be
 * read is not held at all. A cap or media definition is likewise cached only
 * once every dim it names (`dims`) is, at the version the manifest pins,
 * with the value it names — so a reader holding a definition can always
 * read the documentation of the dims it was built from (`getCachedDim`).
 */
class FabricRegistryClient {
  /**
   * @param {string} anchor - The anchor the registry is chartered at; where
   *   its manifests and definitions are is read from its charter
   * @param {number} manifestVersion - The manifest this client reads
   * @param {Object} [options]
   * @param {function(string): Promise<Response>} [options.fetch] - How a URL
   *   is fetched (the runtime's `fetch` when not given)
   */
  constructor(anchor, manifestVersion, options = {}) {
    if (typeof anchor !== 'string' || anchor.length === 0) {
      throw new Error('a fabric registry client is given the registry anchor');
    }
    if (!isPositiveWhole(manifestVersion)) {
      throw new Error(`a fabric registry client reads a manifest version from 1 up, not ${JSON.stringify(manifestVersion)}`);
    }
    this._anchor = anchor;
    this._charter = null;
    this._manifestVersion = manifestVersion;
    this._fetch = options.fetch || ((url) => globalThis.fetch(url));
    this._manifest = null;
    this._caps = new Map();
    this._media = new Map();
    this._aliases = new Map();
    this._dims = new Map();
    // A fetch under way, by what it fetches: one asked for again while it
    // runs is the same fetch.
    this._pending = new Map();
    // What the last failed fetch of each definition came to, by what it
    // fetched, until a fetch of it succeeds: a synchronous lookup says this
    // rather than "not fetched yet" when the registry already answered.
    this._failures = new Map();
    // Lower-case extension → the file media definitions that list it, in the
    // structural order of their URNs: loaded from the whole manifest the first time a file's
    // type is asked (`fileMediaForExtension`), never before.
    this._fileMedia = null;
  }

  /**
   * A client pinned to the manifest the registry has promoted as its latest
   * (the charter's `latest` location): for a host that follows the fabric
   * rather than one snapshot of it.
   * @param {string} anchor
   * @param {Object} [options] - As for the constructor
   * @returns {Promise<FabricRegistryClient>}
   */
  static async latest(anchor, options = {}) {
    const probe = new FabricRegistryClient(anchor, 1, options);
    const charter = await probe.charter();
    const url = charter.location('latest', {});
    const latest = await probe._get(url, 'the latest manifest');
    if (latest === null || typeof latest !== 'object' || !isPositiveWhole(latest.version)) {
      throw new FabricRegistryError(FabricRegistryErrorCodes.PARSE, `${url} does not name a manifest version`);
    }
    const client = new FabricRegistryClient(anchor, latest.version, options);
    client._charter = charter;
    return client;
  }

  /**
   * The registry's charter, fetched once from `<anchor>/charter.json`.
   * Everything this client fetches is where the charter's locations say.
   * @returns {Promise<Charter>}
   */
  async charter() {
    if (this._charter !== null) return this._charter;
    return this._once('charter', async () => {
      try {
        this._charter = await fetchCharter(this._anchor, RegistryKind.FABRIC, this._fetch);
      } catch (error) {
        throw new FabricRegistryError(FabricRegistryErrorCodes.CHARTER,
          `the fabric registry ${this._anchor} has no charter this client can use: ${error.message}`);
      }
      return this._charter;
    });
  }

  /** The URL of one definition: `kind` is caps, media, aliases or dims; `name` what it hashes. */
  async _definitionUrl(kind, name, version) {
    const charter = await this.charter();
    return charter.location('definition', { kind, urn_hash: await sha256Hex(name), version });
  }

  /** The manifest version this client reads. */
  get manifestVersion() {
    return this._manifestVersion;
  }

  /**
   * The body of one registry object. A success is the body; 404 or 410 is the
   * registry's answer that it does not hold the object, and only that is
   * NOT_FOUND. Any other status, and a fetch that got no answer, is
   * FETCH_FAILED, saying the URL, the status or what happened, and the
   * manifest version: a refused fetch is never reported as a missing
   * definition.
   */
  async _get(url, what) {
    let response;
    try {
      response = await this._fetch(url);
    } catch (error) {
      const timedOut = error !== null && typeof error === 'object' && (error.name === 'TimeoutError' || error.name === 'AbortError');
      throw timedOut
        ? fetchFailed(what, url, this._manifestVersion, FetchCause.TIMED_OUT)
        : fetchFailed(what, url, this._manifestVersion, FetchCause.TRANSPORT, { detail: error.message });
    }
    if (response.status === 404 || response.status === 410) {
      throw new FabricRegistryError(FabricRegistryErrorCodes.NOT_FOUND,
        `the registry has no ${what} for fabric manifest v${this._manifestVersion} (HTTP ${response.status} from ${url})`);
    }
    if (!response.ok) {
      throw fetchFailed(what, url, this._manifestVersion, FetchCause.STATUS, { httpStatus: response.status });
    }
    try {
      return await response.json();
    } catch (error) {
      throw new FabricRegistryError(FabricRegistryErrorCodes.PARSE, `${what}: the registry's answer at ${url} is not JSON: ${error.message}`);
    }
  }

  /** The pinned manifest, fetched once. */
  async manifest() {
    if (this._manifest !== null) return this._manifest;
    return this._once('manifest', async () => {
      const url = (await this.charter()).location('manifest', { manifest_version: this._manifestVersion });
      this._manifest = manifestFromJSON(await this._get(url, `manifest v${this._manifestVersion}`), this._manifestVersion);
      return this._manifest;
    });
  }

  /**
   * Fetch `key` once, however many ask for it while it runs, and keep what
   * it came to: a failure is remembered for the synchronous lookups, and a
   * success forgets the failure before it.
   */
  _once(key, fetchIt) {
    if (!this._pending.has(key)) {
      const running = fetchIt()
        .then(value => { this._failures.delete(key); return value; },
          error => { this._failures.set(key, error); throw error; })
        .finally(() => this._pending.delete(key));
      this._pending.set(key, running);
    }
    return this._pending.get(key);
  }

  /**
   * Why a definition a synchronous lookup was asked for is not held: null
   * when the registry's answer is that it has none (the manifest, once
   * fetched, does not name it), else what its last fetch — or the manifest's
   * — came to, or PENDING when it has not been fetched. `key` is the fetch's
   * key, `section` the manifest's map, `name` its key there.
   */
  _notHeld(key, section, name, what) {
    if (this._manifest !== null && this._manifest[section][name] === undefined) return null;
    const failure = this._failures.get(key) || (this._manifest === null ? this._failures.get('manifest') : undefined);
    if (failure !== undefined) throw failure;
    throw new FabricRegistryError(FabricRegistryErrorCodes.PENDING,
      `${what} is not held: it has not been fetched for fabric manifest v${this._manifestVersion}`);
  }

  async _defver(section, name, what) {
    const manifest = await this.manifest();
    const defver = manifest[section][name];
    if (defver === undefined) {
      throw new FabricRegistryError(FabricRegistryErrorCodes.NOT_FOUND, `${what} is not part of manifest v${this._manifestVersion}`);
    }
    return defver;
  }

  /**
   * The media definition a media URN names.
   * @returns {Promise<MediaDef>}
   */
  async getMediaDef(urn) {
    const canonical = mediaDefinitionKey(urn);
    if (this._media.has(canonical)) return this._media.get(canonical);
    return this._once(`media ${canonical}`, async () => {
      const defver = await this._defver('media', canonical, `media definition '${canonical}'`);
      const url = await this._definitionUrl('media', canonical, defver);
      const def = mediaDefFromStored(await this._get(url, `media definition '${canonical}'`), canonical, defver);
      await this._ensureDimsCached(`media def '${canonical}'`, def.dims);
      this._media.set(canonical, def);
      return def;
    });
  }

  /**
   * The cap a cap URN or a cap alias names, held to the definition rules,
   * with every media definition it names.
   * @returns {Promise<Cap>}
   */
  async getCap(urnOrAlias) {
    const urn = isAliasToken(urnOrAlias) ? await this._aliasTargetOfKind(urnOrAlias, ALIAS_TARGET_CAP) : urnOrAlias;
    const canonical = CapUrn.fromString(urn).toString();
    if (this._caps.has(canonical)) return this._caps.get(canonical);
    return this._once(`cap ${canonical}`, () => this._fetchCap(canonical));
  }

  async _fetchCap(canonical) {
    const defver = await this._defver('caps', canonical, `cap '${canonical}'`);
    const url = await this._definitionUrl('caps', canonical, defver);
    const cap = capFromStored(await this._get(url, `cap '${canonical}'`), canonical, defver);
    // Every published media definition the cap is held with, the universal
    // type `media:` among them (the fabric defines it like any other media
    // URN): each shape of the base of every media URN the cap names, by
    // `referenceBase` and `splits`. `media:enc=utf8;fmt=json;!ext` refines the
    // published `media:enc=utf8;fmt=json` by an absence, and
    // `media:enc=utf8;text=prose|pip-requirements;!ext` names one kind for each
    // value, the prose definition and the pip requirements definition. Each
    // shape is held with the reference that named it first.
    const named = new Map();
    const name = (text) => {
      const reference = MediaUrn.fromString(text);
      for (const shape of reference.referenceBase().splits()) {
        const key = shape.toString();
        if (!named.has(key)) named.set(key, reference.toString());
      }
    };
    name(cap.urn.getInSpec());
    name(cap.urn.getOutSpec());
    for (const arg of cap.args) {
      name(arg.media_urn);
      name(arg.acceptedUrn());
    }
    for (const output of cap.getOutputs()) name(output.media_urn);
    const manifest = await this.manifest();
    for (const [shape, reference] of named) {
      if (manifest.media[shape] === undefined) {
        throw new FabricRegistryError(FabricRegistryErrorCodes.NOT_FOUND,
          `cap '${canonical}' references media URN '${reference}', whose shape '${shape}' is not in manifest v${this._manifestVersion}`);
      }
      await this.getMediaDef(shape);
    }
    // Every dim the cap names, at its pinned version, with the value named.
    await this._ensureDimsCached(`cap '${canonical}'`, cap.dims);
    this._caps.set(canonical, cap);
    return cap;
  }

  /**
   * The alias of that name, matched against what was asked: its name and
   * the version the manifest pins, and a target that is a cap or a media URN.
   * @returns {Promise<StoredAlias>}
   */
  async getAlias(name) {
    const normalized = normalizeAliasName(name);
    if (this._aliases.has(normalized)) return this._aliases.get(normalized);
    return this._once(`alias ${normalized}`, () => this._fetchAlias(normalized));
  }

  async _fetchAlias(normalized) {
    const defver = await this._defver('aliases', normalized, `alias '${normalized}'`);
    const url = await this._definitionUrl('aliases', normalized, defver);
    const obj = await this._get(url, `alias '${normalized}'`);
    if (obj === null || typeof obj !== 'object' || typeof obj.name !== 'string' || typeof obj.target !== 'string') {
      throw new FabricRegistryError(FabricRegistryErrorCodes.PARSE, `the registry's alias '${normalized}' is not an alias`);
    }
    if (obj.name !== normalized) {
      throw new FabricRegistryError(FabricRegistryErrorCodes.PARSE, `alias object name '${obj.name}' does not match requested name '${normalized}'`);
    }
    if (obj.version !== defver) {
      throw new FabricRegistryError(FabricRegistryErrorCodes.PARSE,
        `alias '${normalized}' object reports version ${JSON.stringify(obj.version)} but manifest pins defver ${defver}`);
    }
    const kind = classifyAliasTarget(obj.target);
    if (kind === null) {
      throw new FabricRegistryError(FabricRegistryErrorCodes.VALIDATION, `alias '${normalized}' target '${obj.target}' is neither a cap nor a media URN`);
    }
    const target = kind === ALIAS_TARGET_CAP ? CapUrn.fromString(obj.target).toString() : MediaUrn.fromString(obj.target).toString();
    const alias = new StoredAlias(normalized, target, defver);
    this._aliases.set(normalized, alias);
    return alias;
  }

  /**
   * A dim's definition — its title, documentation and values, each value
   * with its own — by name (held first, then the registry), at the version
   * the pinned manifest names.
   * @param {string} name
   * @returns {Promise<StoredDim>}
   */
  async getDim(name) {
    if (!isDimName(name)) {
      throw new FabricRegistryError(FabricRegistryErrorCodes.VALIDATION, `'${name}' is not a dim name`);
    }
    if (this._dims.has(name)) return this._dims.get(name);
    return this._once(`dim ${name}`, async () => this._fetchDim(name, await this._defver('dims', name, `dim '${name}'`)));
  }

  async _fetchDim(name, defver) {
    const url = await this._definitionUrl('dims', name, defver);
    const dim = checkedDim(await this._get(url, `dim '${name}'`), name, defver);
    this._dims.set(name, dim);
    return dim;
  }

  /**
   * The held dim of that name, or null. Every dim a held cap or media
   * definition names is held with it.
   * @param {string} name
   * @returns {StoredDim|null}
   */
  getCachedDim(name) {
    return this._dims.get(name) || null;
  }

  /**
   * The version the pinned manifest names for a dim, without fetching its
   * body.
   * @param {string} name
   * @returns {Promise<number>}
   */
  async dimDefverFor(name) {
    return this._defver('dims', name, `dim '${name}'`);
  }

  /**
   * Insert a dim into the cache, keyed by its name: the seam a host or a
   * test seeds dims through without a registry behind it.
   * @param {StoredDim} dim
   */
  insertCachedDimForTest(dim) {
    this._dims.set(dim.name, dim);
  }

  /**
   * Make sure every dim a definition names is held, fetching the ones that
   * are not at the version the manifest pins, and that each names a value
   * the dim declares. `owner` names the definition in errors. Nothing about
   * the definition itself is cached here: its fetcher caches it only once
   * this succeeds. That each dim is named once was held when the definition
   * was parsed.
   */
  async _ensureDimsCached(owner, dims) {
    for (const r of dims) {
      let dim = this._dims.get(r.dim);
      if (dim === undefined) {
        const defver = (await this.manifest()).dims[r.dim];
        if (defver === undefined) {
          throw new FabricRegistryError(FabricRegistryErrorCodes.NOT_FOUND,
            `${owner} names dim '${r.dim}', which is not in manifest v${this._manifestVersion}`);
        }
        // The dim's own failure, as it is: a refused fetch stays a refused
        // fetch, and only the registry's 404 is NOT_FOUND.
        dim = await this._once(`dim ${r.dim}`, () => this._fetchDim(r.dim, defver));
      }
      if (dim.value(r.value) === null) {
        throw new FabricRegistryError(FabricRegistryErrorCodes.VALIDATION,
          `${owner} names value '${r.value}' of dim '${r.dim}', which the dim does not declare`);
      }
    }
  }

  async _aliasTargetOfKind(name, kind) {
    const alias = await this.getAlias(name);
    if (classifyAliasTarget(alias.target) !== kind) {
      throw new FabricRegistryError(FabricRegistryErrorCodes.VALIDATION,
        `alias '${alias.name}' names '${alias.target}', which is not a ${kind} URN`);
    }
    return alias.target;
  }

  /**
   * Fetch every alias and every cap the pinned manifest names, each cap with
   * the media definitions it names: what reading any machine of the fabric
   * takes. Media no cap names are not fetched; `getMediaDef` reads one.
   * Fetches run a few at a time, and the first failure is the answer.
   */
  async loadAll() {
    const manifest = await this.manifest();
    const inTurn = async (names, fetchOne) => {
      for (let at = 0; at < names.length; at += LOAD_ALL_AT_ONCE) {
        await Promise.all(names.slice(at, at + LOAD_ALL_AT_ONCE).map(fetchOne));
      }
    };
    await inTurn(Object.keys(manifest.aliases), name => this.getAlias(name));
    await inTurn(Object.keys(manifest.caps), urn => this.getCap(urn));
  }

  /**
   * The file media types a file with this extension can be: every media
   * definition the pinned manifest names whose URN carries the `ext=`
   * file-type tag and whose `extensions` list the extension (any case), in
   * the structural order of their URNs (`MediaUrn.structuralCmp`), each once
   * up to equivalence. Empty when the fabric declares no file type for it.
   *
   * The first call loads every file media definition the manifest names:
   * those this client does not hold yet are fetched, a few at a time, and
   * held like any other fetched definition; later calls answer from memory.
   * A definition that cannot be had fails the call (FILE_TYPES), naming
   * each one and why: an answer from part of the fabric's file types would
   * be a wrong answer. A failed load is not kept; the next call loads again.
   * @param {string} extension - Without its leading dot
   * @returns {Promise<MediaDef[]>}
   */
  async fileMediaForExtension(extension) {
    const index = this._fileMedia !== null
      ? this._fileMedia
      : await this._once('file media', () => this._loadFileMedia());
    return [...(index.get(extension.toLowerCase()) || [])];
  }

  /**
   * The fabric's file types that are bookends: every media definition the
   * pinned manifest publishes with an `ext` tag that lists file extensions,
   * the types a file is detected as, in the structural order of their URNs
   * (`MediaUrn.structuralCmp`), each once up to equivalence. They are loaded
   * as `fileMediaForExtension` loads them, so a definition that cannot be had
   * fails the call (FILE_TYPES), naming each one and why.
   * @returns {Promise<MediaUrn[]>}
   */
  async fileTypeBookends() {
    const index = this._fileMedia !== null
      ? this._fileMedia
      : await this._once('file media', () => this._loadFileMedia());
    return inStructuralOrder([...index.values()].flat()).map(def => MediaUrn.fromString(def.mediaUrn));
  }

  async _loadFileMedia() {
    const fileTypes = fileTypesOf(await this.manifest());
    const defs = [];
    const missing = [];
    for (const [urn] of fileTypes) {
      const held = this._media.get(urn);
      if (held !== undefined) defs.push(held);
      else missing.push(urn);
    }
    const failures = [];
    let next = 0;
    const fetchInTurn = async () => {
      while (next < missing.length) {
        const urn = missing[next];
        next += 1;
        try {
          defs.push(await this.getMediaDef(urn));
        } catch (error) {
          if (!(error instanceof FabricRegistryError)) throw error;
          failures.push(`${urn}: ${error.message}`);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(FILE_MEDIA_FETCHES_AT_ONCE, missing.length) }, fetchInTurn));
    if (failures.length > 0) {
      failures.sort(compareCodePoints);
      throw new FabricRegistryError(FabricRegistryErrorCodes.FILE_TYPES,
        `${failures.length} of the ${fileTypes.length} file media types of manifest v${this._manifestVersion} could not be loaded, ` +
        `so no file's type can be told from its extension: ${failures.join('; ')}`,
        { manifestVersion: this._manifestVersion, failures });
    }
    const index = new Map();
    for (const def of defs) {
      for (const ext of def.extensions) {
        const key = ext.toLowerCase();
        if (!index.has(key)) index.set(key, []);
        index.get(key).push(def);
      }
    }
    for (const [key, listed] of index) index.set(key, inStructuralOrder(listed));
    this._fileMedia = index;
    return index;
  }

  /** Every cap fetched so far. */
  cachedCaps() {
    return [...this._caps.values()];
  }

  /** Every media definition fetched so far. */
  cachedMediaDefs() {
    return [...this._media.values()];
  }

  /**
   * The fetched definition of the cap a URN names; null when the registry
   * has none; and, thrown, why it is not held when it may well exist: its
   * fetch failed (FETCH_FAILED, or another refusal), or it is PENDING.
   */
  capDefinition(urn) {
    const canonical = CapUrn.fromString(urn).toString();
    if (this._caps.has(canonical)) return this._caps.get(canonical);
    return this._notHeld(`cap ${canonical}`, 'caps', canonical, `cap '${canonical}'`);
  }

  /** The fetched definition of the media a URN names, as `capDefinition` answers. */
  mediaDefinition(urn) {
    const canonical = mediaDefinitionKey(urn);
    if (this._media.has(canonical)) return this._media.get(canonical);
    return this._notHeld(`media ${canonical}`, 'media', canonical, `media definition '${canonical}'`);
  }

  /**
   * The fetched definitions a media URN resolves to: the definition of each
   * shape of its base, in the shapes' order (`mediaShapeDefinitions`). A URN
   * naming one kind gives one; `media:enc=utf8;text=prose|pip-requirements;!ext`
   * gives the prose definition and the pip requirements definition. A shape
   * not at hand is what `mediaDefinition` says of it: null when the registry
   * has none, thrown when it is not held.
   * @returns {MediaDef[]|null}
   */
  shapeDefinitions(urn) {
    return mediaShapeDefinitions(this, urn);
  }

  /**
   * The title of a media URN, as a cap side is titled: the title of each
   * definition it resolves to (`shapeDefinitions`), joined by " or ".
   * @returns {string|null}
   */
  mediaTitle(urn) {
    const definitions = this.shapeDefinitions(urn);
    return definitions === null ? null : titleOfShapes(definitions);
  }

  /**
   * The URN a fetched alias names; null when the registry has no alias by
   * that name (or the name is none an alias can have); and, thrown, why it
   * is not held when the manifest names it — it exists, so it is never
   * reported as undefined.
   */
  aliasTarget(name) {
    if (!isAliasToken(name)) return null;
    const normalized = normalizeAliasName(name);
    const alias = this._aliases.get(normalized);
    if (alias) return alias.target;
    return this._notHeld(`alias ${normalized}`, 'aliases', normalized, `alias '${normalized}'`);
  }

  /**
   * Insert an alias into the cache, keyed by its normalized name: the seam a
   * host or a test seeds aliases through without a registry behind it.
   * @param {StoredAlias} alias
   */
  insertCachedAliasForTest(alias) {
    this._aliases.set(normalizeAliasName(alias.name), alias);
  }

  /**
   * The display alias for a `cap:`/`media:` URN among the fetched aliases:
   * the SHORTEST name that names it, ties broken alphabetically. Null when
   * none does, or when the text is neither kind of URN.
   * @param {string} urn
   * @returns {string|null}
   */
  displayAliasForUrn(urn) {
    const kind = classifyAliasTarget(urn);
    let canonical;
    if (kind === ALIAS_TARGET_CAP) canonical = CapUrn.fromString(urn).toString();
    else if (kind === ALIAS_TARGET_MEDIA) canonical = mediaDefinitionKey(urn);
    else return null;
    const names = [];
    for (const alias of this._aliases.values()) {
      if (alias.target === canonical) names.push(alias.name);
    }
    return selectDisplayAlias(names);
  }

  /**
   * Every fetched alias whose target is a cap URN, as [name, capUrn] pairs.
   * @returns {Array<[string, string]>}
   */
  cachedCapAliases() {
    const pairs = [];
    for (const alias of this._aliases.values()) {
      if (classifyAliasTarget(alias.target) === ALIAS_TARGET_CAP) pairs.push([alias.name, alias.target]);
    }
    return pairs;
  }

  /** Forget everything fetched: the next lookup reads the registry again. */
  invalidate() {
    this._manifest = null;
    this._caps.clear();
    this._media.clear();
    this._aliases.clear();
    this._dims.clear();
    this._pending.clear();
    this._failures.clear();
    this._fileMedia = null;
  }
}

// ============================================================================
// What a file is: the one detection every host runs
// ============================================================================
//
// A file's extension names the file media types the fabric declares for it
// (its candidates: every definition in the pinned manifest that carries the
// `ext=` file-type tag and lists the extension, in the structural order of
// their URNs, `FabricRegistryClient.fileMediaForExtension`). Each candidate is
// the kind a file may be, read complete: a key it does not name the file does
// not have. Its content decides between them, by the proved model
// (formal/CapDAG/Detect.lean, run here from ./formal):
//
// - a candidate whose definition declares validation rules the content fails
//   never stands;
// - a candidate under a cartridge's content-inspection adapter stands only if
//   a consulted cartridge claims the file as it, or as a kind inside it (the
//   adapter speaks for its whole domain);
// - any other candidate stands if the content met rules it declares, or if it
//   is a base of the extension that no proven candidate is disjoint from: the
//   extension presumes it, and what the bytes prove (rules met, or a
//   cartridge's claim) outweighs that presumption.
//
// A file two of whose standing candidates no file can be at once is refused,
// naming both (TWO_KINDS): either nothing in its bytes proves either, or its
// bytes prove both. Of what stands, each line of refinement keeps only its
// most specific member. A `list` tag stays: it says what the content is (a CSV
// file is a list of records), never how many values are in transit, which is
// the planner's `is_sequence`. What is left is what the file is; more than one
// is a genuine alternative a host may offer. `primaryMedia` picks the one a
// host that cannot ask uses, of what detection settled.
//
// Without the bytes (a source named by its extension, a host with no file in
// hand) a file is one of the kinds its extension names, and so the least type
// that holds them all, their join (`extensionType`); an extension whose join
// has a shape that is no file type names no source and is refused, naming its
// kinds (NAMES_NO_SOURCE).
//
// What is done here is the I/O the model is handed: reading the content,
// evaluating each definition's rules against it, and asking the cartridges.
// Reading a file needs Node's file system.

/** How much of a file's content detection reads: its first 100 KiB. */
const MAX_CONTENT_INSPECTION_BYTES = 100 * 1024;

const FileMediaErrorCodes = Object.freeze({
  /** The file does not exist. */
  NOT_FOUND: 'NotFound',
  /** The file cannot be read for want of permission. */
  PERMISSION_DENIED: 'PermissionDenied',
  /** Reading the file failed otherwise; `error` is what the file system said. */
  IO: 'Io',
  /** The file's content cannot be told apart, or a definition it is held to is defective. */
  INSPECTION_FAILED: 'InspectionFailed',
  /**
   * The file could not be inspected: a cartridge owning one of its candidates
   * was asked what it is and failed, so nothing was decided. `failures` holds
   * each one as `{cartridge, reason}`, in the order the cartridges were asked.
   */
  NOT_INSPECTED: 'NotInspected',
  /** The file has no extension to tell its type from. */
  NO_EXTENSION: 'NoExtension',
  /** The fabric declares no file media type for the file's extension. */
  UNKNOWN_EXTENSION: 'UnknownExtension',
  /** The fabric's file media types could not be loaded; `error` is the registry's. */
  FABRIC_UNAVAILABLE: 'FabricUnavailable',
  /**
   * Two of the file's standing candidates are kinds no file is at once:
   * `first` and `second` name them, and `proven` says whether its bytes prove
   * both (otherwise nothing in them proves either).
   */
  TWO_KINDS: 'TwoKinds',
  /**
   * A file known only by its extension is the join of the extension's kinds,
   * and this join has a shape that is no file type, so no plan begins on it:
   * the extension names no source. `extension`, `kinds` (MediaUrn[]) and
   * `join` (a MediaUrn) name them.
   */
  NAMES_NO_SOURCE: 'NamesNoSource',
});

/**
 * Why a file's media could not be told. `code` is one of
 * FileMediaErrorCodes; `path` is the file; `extension`, `reason` and `error`
 * are there when the code has them.
 */
class FileMediaError extends Error {
  constructor(code, message, fields = {}) {
    super(message);
    this.name = 'FileMediaError';
    this.code = code;
    Object.assign(this, fields);
  }
}

/**
 * Where a host's content-inspection adapters come from. `adaptersFor(candidates)`
 * takes a file's candidate media (MediaUrn[]) and returns the cartridges to
 * consult for it, as `[cartridge id, adapter MediaUrn]` pairs: one for each
 * cartridge one of whose adapters some candidate conforms to.
 */
class AdapterSource {
  adaptersFor(_candidates) {
    throw new Error('an AdapterSource says which cartridges inspect a file');
  }
}

/** A host with no content-inspection adapters. */
class NoAdapters extends AdapterSource {
  adaptersFor() {
    return [];
  }
}

/**
 * How a host asks a cartridge what a file is. `invokeAdapterSelection(cartridgeId,
 * filePath)` resolves to the media URNs (strings) the cartridge claims the
 * file as, or null when it claims nothing: the cap's output is optional, and
 * an empty END is the one way to say so. An answer that fires with no body, or
 * with no media URN, is an error. A cartridge that cannot be asked, or fails,
 * is reported by throwing a FileMediaError; anything else it throws is a
 * defect of the host, and propagates.
 */
class CartridgeAdapterInvoker {
  async invokeAdapterSelection(_cartridgeId, _filePath) {
    throw new Error('a CartridgeAdapterInvoker says how a cartridge is asked about a file');
  }
}

/** A host that asks no cartridge: it has none to ask, and being asked to is a defect. */
class NoInvoker extends CartridgeAdapterInvoker {
  async invokeAdapterSelection(cartridgeId) {
    throw new Error(`a host with no adapters was asked to consult cartridge '${cartridgeId}'`);
  }
}

/** What a file is. */
class FileMedia {
  /**
   * @param {string} path - The file
   * @param {number} sizeBytes - Its size
   * @param {string} extension - Its extension, lowercased
   * @param {string[]} candidates - Every file media type the fabric declares for the extension
   * @param {string[]} media - What the file is: one entry, or several genuine
   *   alternatives, in the candidates' order
   */
  constructor(path, sizeBytes, extension, candidates, media) {
    this.path = path;
    this.sizeBytes = sizeBytes;
    this.extension = extension;
    this.candidates = Object.freeze([...candidates]);
    this.media = Object.freeze([...media]);
    Object.freeze(this);
  }

  /**
   * The one media a host that cannot ask labels the file with: the primary of
   * what detection settled (`primaryMedia`).
   */
  primary() {
    const primary = primaryMedia(this.media);
    if (primary === null) throw new Error(`the FileMedia of ${this.path} holds no media`);
    return primary;
  }
}

/** A definition's validation rules that cannot be applied: a defect of the definition. */
class DefectiveRules extends Error {}

const DETECT_RULES = Object.freeze({
  unruled: Object.freeze({ kind: 'unruled' }),
  met: Object.freeze({ kind: 'met' }),
  unmet: Object.freeze({ kind: 'unmet' }),
});

const RULE_KEYS = Object.freeze(['pattern', 'min_length', 'max_length', 'allowed_values', 'min', 'max', 'signature']);

const ruleIsSet = (rules, key) => rules[key] !== undefined && rules[key] !== null;

/** A number as a file's whole text reads as one: decimal, with an exponent, or infinity or NaN. */
const CONTENT_NUMBER = /^[+-]?(?:(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|inf|infinity|nan)$/i;

function contentNumber(text) {
  if (!CONTENT_NUMBER.test(text)) return null;
  const unsigned = text.replace(/^[+-]/, '').toLowerCase();
  const negative = text.startsWith('-');
  if (unsigned === 'nan') return NaN;
  if (unsigned === 'inf' || unsigned === 'infinity') return negative ? -Infinity : Infinity;
  return Number(text);
}

/**
 * Does the content meet the rules? The content is bytes; a rule about text
 * is met only by content that is UTF-8. Lengths are in bytes. An invalid
 * pattern is a defect of the definition, thrown as DefectiveRules naming it.
 */
function contentMeets(content, text, urn, rules) {
  if (ruleIsSet(rules, 'signature') && !signatureHeldBy(rules.signature, content.bytes)) return false;
  if (ruleIsSet(rules, 'pattern')) {
    let compiled;
    try {
      compiled = new RegExp(rules.pattern, 'u');
    } catch (error) {
      throw new DefectiveRules(
        `the media definition '${urn}' declares an invalid validation pattern '${rules.pattern}': ${error.message}`);
    }
    if (text === null || !compiled.test(text)) return false;
  }
  if (ruleIsSet(rules, 'min_length') && content.bytes.length < rules.min_length) return false;
  if (ruleIsSet(rules, 'max_length') && content.bytes.length > rules.max_length) return false;
  if (ruleIsSet(rules, 'allowed_values')) {
    if (text === null || !rules.allowed_values.includes(text.trim())) return false;
  }
  if (ruleIsSet(rules, 'min') || ruleIsSet(rules, 'max')) {
    const value = text === null ? null : contentNumber(text.trim());
    if (value === null) return false;
    if ((ruleIsSet(rules, 'min') && value < rules.min) || (ruleIsSet(rules, 'max') && value > rules.max)) return false;
  }
  return true;
}

/**
 * The content as UTF-8 text, decoded as a stream: a character the window of a
 * longer file divides at its end is the window's, not the encoding's, and is
 * left out. Null when the bytes are no UTF-8.
 */
function contentText(content) {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(content.bytes, { stream: !content.whole });
  } catch (_notUtf8) {
    return null;
  }
}

/**
 * The rules a definition declares, held to their kinds: a pattern is a
 * string, a length a whole number from 0 up, the allowed values strings, a
 * bound a finite number, and a signature lower-case hexadecimal bytes at a
 * whole-number offset, with a positive whole-number stride. A rule of another kind is a defect of the
 * definition, thrown as DefectiveRules naming it and the rule.
 */
function checkedRules(urn, rules) {
  if (typeof rules !== 'object' || Array.isArray(rules)) {
    throw new DefectiveRules(`the media definition '${urn}' declares validation that is not an object`);
  }
  const defect = (key, kind) => new DefectiveRules(
    `the media definition '${urn}' declares the validation rule '${key}' as ${JSON.stringify(rules[key])}, which is not ${kind}`);
  if (ruleIsSet(rules, 'pattern') && typeof rules.pattern !== 'string') throw defect('pattern', 'a string');
  for (const key of ['min_length', 'max_length']) {
    if (ruleIsSet(rules, key) && !(Number.isInteger(rules[key]) && rules[key] >= 0)) throw defect(key, 'a whole number from 0 up');
  }
  if (ruleIsSet(rules, 'allowed_values') &&
      !(Array.isArray(rules.allowed_values) && rules.allowed_values.every(value => typeof value === 'string'))) {
    throw defect('allowed_values', 'a list of strings');
  }
  for (const key of ['min', 'max']) {
    if (ruleIsSet(rules, key) && !(typeof rules[key] === 'number' && Number.isFinite(rules[key]))) throw defect(key, 'a finite number');
  }
  if (ruleIsSet(rules, 'signature')) {
    const defect = signatureDefect(rules.signature);
    if (defect !== null) throw new DefectiveRules(`the media definition '${urn}' declares an invalid signature: ${defect}`);
  }
  return rules;
}

/**
 * A byte signature's stride, or null when it has none: a stride left out and
 * a stride of null are both no stride, as every library reads a definition.
 */
function signatureStride(signature) {
  return signature.stride === undefined || signature.stride === null ? null : signature.stride;
}

/**
 * What is wrong with a byte signature, naming its field, or null when it is
 * one: `hex` an even number of lower-case hexadecimal digits, `offset` a whole
 * number from 0, and `stride`, when it has one, a positive whole number.
 */
function signatureDefect(signature) {
  if (typeof signature !== 'object' || signature === null || Array.isArray(signature)) {
    return 'a signature is a table of hex, offset and an optional stride';
  }
  const unknown = Object.keys(signature).find(key => !['hex', 'offset', 'stride'].includes(key));
  if (unknown !== undefined) return `a signature has no field '${unknown}'`;
  if (typeof signature.hex !== 'string' || !/^(?:[0-9a-f]{2})+$/.test(signature.hex)) {
    return `signature.hex '${signature.hex}' is no bytes: an even number of hex digits, lower case`;
  }
  if (!Number.isInteger(signature.offset) || signature.offset < 0) {
    return `signature.offset '${signature.offset}' is no offset: a whole number, 0 or more`;
  }
  const stride = signatureStride(signature);
  if (stride !== null && !(Number.isInteger(stride) && stride >= 1)) {
    return `signature.stride '${signature.stride}' is no stride: a positive whole number`;
  }
  return null;
}

/**
 * Whether `bytes`, what was read of a file, hold a byte signature: its bytes
 * at its offset and, with a stride, at every `offset + k·stride` whose whole
 * signature the bytes hold. Bytes shorter than offset and signature do not
 * hold it. The signature is one `signatureDefect` finds nothing wrong with.
 */
function signatureHeldBy(signature, bytes) {
  const expected = Uint8Array.from(signature.hex.match(/../g), pair => parseInt(pair, 16));
  if (bytes.length < signature.offset + expected.length) return false;
  const at = start => expected.every((b, i) => bytes[start + i] === b);
  const stride = signatureStride(signature);
  if (stride === null) return at(signature.offset);
  for (let start = signature.offset; start + expected.length <= bytes.length; start += stride) {
    if (!at(start)) return false;
  }
  return true;
}

/** What a candidate's rules say of the content, as the model takes it. */
function rulesVerdict(content, text, candidate) {
  // What a kind says of its encoding, its bytes show: a kind that says it is
  // UTF-8 (`enc=utf8`) is refuted by bytes that are no UTF-8, whatever rules
  // it declares. The check refutes and never proves.
  if (candidate.urn.hasTag('enc', 'utf8') && text === null) return DETECT_RULES.unmet;
  const declared = candidate.validation;
  if (declared === null || declared === undefined) return DETECT_RULES.unruled;
  const rules = checkedRules(candidate.urn, declared);
  if (!RULE_KEYS.some(key => ruleIsSet(rules, key))) return DETECT_RULES.unruled;
  return contentMeets(content, text, candidate.urn, rules) ? DETECT_RULES.met : DETECT_RULES.unmet;
}

/**
 * The candidates that stand (the model's `stands`), in the candidates'
 * order, or the two standing candidates no file is both (the model's
 * `refusal`). `content` is `{ bytes: Uint8Array, whole: boolean }`: what was
 * read of the file, at most MAX_CONTENT_INSPECTION_BYTES, and whether it is
 * the whole file. `candidates` are `{ urn: MediaUrn, validation }`; `verdict`
 * is `{ owners: MediaUrn[], claimed: MediaUrn[] }`.
 * @returns {{ stand: MediaUrn[] } | { refused: { first: MediaUrn, second: MediaUrn, proven: boolean } }}
 */
function survivingCandidates(content, candidates, verdict) {
  const text = contentText(content);
  const modelled = candidates.map(c => ({ urn: modelUrn(c.urn._urn), rules: rulesVerdict(content, text, c) }));
  const owners = verdict.owners.map(u => modelUrn(u._urn));
  const claims = verdict.claimed.map(u => modelUrn(u._urn));
  const refused = model.refusal(modelled, owners, claims);
  if (refused !== null) {
    const [i, j] = refused.map(Number);
    return {
      refused: {
        first: candidates[i].urn,
        second: candidates[j].urn,
        proven: model.proven(owners, claims, modelled[i]),
      },
    };
  }
  return { stand: candidates.filter((_c, i) => model.stands(modelled, owners, claims, modelled[i])).map(c => c.urn) };
}

/**
 * Keep only the most specific member of each line of refinement among what
 * stands (the model's `mostSpecific`), in order.
 * @returns {string[]}
 */
function settle(survivors) {
  const distinct = [];
  for (const urn of survivors) {
    if (!distinct.some(seen => seen.isEquivalent(urn))) distinct.push(urn);
  }
  const all = distinct.map(u => modelUrn(u._urn));
  return distinct.filter((_u, i) => model.mostSpecific(all, all[i])).map(u => u.toString());
}

/**
 * The one media a host that cannot ask uses, of what detection settled
 * (`FileMedia.media`): the most specific, the first of them on a tie (the
 * model's `primary`). It is taken only of what detection settles, never of the
 * kinds an extension names (`extensionMedia`), which it would choose among by
 * their order: a file known by its name alone is their join (`extensionType`).
 * Null only for an empty list; a member that is no media URN is an error
 * naming it.
 * @param {string[]} media
 * @returns {string|null}
 */
function primaryMedia(media) {
  const all = media.map(m => {
    let urn;
    try {
      urn = MediaUrn.fromString(m);
    } catch (error) {
      throw new Error(`'${m}' is no media URN: ${error.message}`);
    }
    return modelUrn(urn._urn);
  });
  const at = model.primary(all);
  return at === null ? null : media[Number(at)];
}

/** A file's extension, lowercased; empty when it has none. */
function lowercaseExtension(filePath) {
  const { path } = nodeModules('telling a file\'s media');
  return path.extname(filePath).slice(1).toLowerCase();
}

/**
 * The file media types a file with this extension can be, with their
 * validation rules: the fabric's answer, loaded when first asked.
 */
async function candidatesFor(filePath, extension, registry) {
  if (extension.length === 0) {
    throw new FileMediaError(FileMediaErrorCodes.NO_EXTENSION,
      `${filePath} has no extension to tell its type from`, { path: filePath });
  }
  let defs;
  try {
    defs = await registry.fileMediaForExtension(extension);
  } catch (error) {
    if (!(error instanceof FabricRegistryError)) throw error;
    throw new FileMediaError(FileMediaErrorCodes.FABRIC_UNAVAILABLE,
      `the type of ${filePath} cannot be told: ${error.message}`, { path: filePath, reason: error.message, error });
  }
  if (defs.length === 0) {
    throw new FileMediaError(FileMediaErrorCodes.UNKNOWN_EXTENSION,
      `the fabric declares no file type for the extension .${extension} of ${filePath}`, { path: filePath, extension });
  }
  return defs.map(def => {
    let urn;
    try {
      urn = MediaUrn.fromString(def.mediaUrn);
    } catch (error) {
      const reason = `the fabric's media definition '${def.mediaUrn}' has no valid URN: ${error.message}`;
      throw new FileMediaError(FileMediaErrorCodes.INSPECTION_FAILED,
        `Content inspection failed for ${filePath}: ${reason}`, { path: filePath, reason });
    }
    return { urn, validation: def.validation };
  });
}

/** The file's size and its first MAX_CONTENT_INSPECTION_BYTES. */
async function readPrefix(filePath) {
  const { fs } = nodeModules('reading a file to tell its media');
  const failed = error => {
    if (error.code === 'ENOENT') {
      return new FileMediaError(FileMediaErrorCodes.NOT_FOUND, `Path not found: ${filePath}`, { path: filePath });
    }
    if (error.code === 'EACCES' || error.code === 'EPERM') {
      return new FileMediaError(FileMediaErrorCodes.PERMISSION_DENIED, `Permission denied: ${filePath}`, { path: filePath });
    }
    return new FileMediaError(FileMediaErrorCodes.IO, `IO error at ${filePath}: ${error.message}`, { path: filePath, error });
  };
  let handle;
  try {
    handle = await fs.promises.open(filePath, 'r');
  } catch (error) {
    throw failed(error);
  }
  try {
    const size = (await handle.stat()).size;
    const buffer = new Uint8Array(Math.min(size, MAX_CONTENT_INSPECTION_BYTES));
    let filled = 0;
    while (filled < buffer.length) {
      const { bytesRead } = await handle.read(buffer, filled, buffer.length - filled, filled);
      if (bytesRead === 0) break;
      filled += bytesRead;
    }
    return { size, content: buffer.subarray(0, filled) };
  } catch (error) {
    throw failed(error);
  } finally {
    await handle.close();
  }
}

/**
 * Ask every cartridge whose adapter covers a candidate what the file is. A
 * cartridge that has nothing to claim gives no answer, and claims nothing. One
 * that fails — its answer an error, or it could not be asked at all — judged
 * nothing, so the file is not inspected: once every owner has been asked, the
 * failures end detection as NOT_INSPECTED, in the order the cartridges were
 * asked, and no candidate is decided.
 * @returns {Promise<{owners: MediaUrn[], claimed: MediaUrn[]}>}
 */
async function consult(filePath, candidates, adapters, invoker) {
  const pairs = adapters.adaptersFor(candidates.map(c => c.urn));
  const verdict = { owners: [], claimed: [] };
  const failures = [];
  const asked = new Set();
  for (const [cartridgeId, adapterUrn] of pairs) {
    if (typeof cartridgeId !== 'string' || !(adapterUrn instanceof MediaUrn)) {
      throw new Error('an AdapterSource answers with [cartridge id, adapter MediaUrn] pairs');
    }
    verdict.owners.push(adapterUrn);
    if (asked.has(cartridgeId)) continue;
    asked.add(cartridgeId);
    let claims;
    try {
      claims = await invoker.invokeAdapterSelection(cartridgeId, filePath);
    } catch (error) {
      if (!(error instanceof FileMediaError)) throw error;
      const reason = error.code === FileMediaErrorCodes.INSPECTION_FAILED && typeof error.reason === 'string'
        ? error.reason
        : error.message;
      failures.push({ cartridge: cartridgeId, reason });
      continue;
    }
    if (claims === null) continue;
    if (!Array.isArray(claims) || !claims.every(claim => typeof claim === 'string')) {
      throw new Error(`the invoker answered for cartridge '${cartridgeId}' with something that is neither null nor a list of media URNs`);
    }
    for (const claim of claims) {
      try {
        verdict.claimed.push(MediaUrn.fromString(claim));
      } catch (error) {
        console.error(`[capdag] cartridge '${cartridgeId}' claimed ${filePath} as '${claim}', which is no media URN: ${error.message}`);
      }
    }
  }
  if (failures.length > 0) {
    const said = failures
      .map((f, i) => `${i === 0 ? ':' : ';'} the cartridge '${f.cartridge}' failed: ${f.reason}`)
      .join('');
    throw new FileMediaError(FileMediaErrorCodes.NOT_INSPECTED, `${filePath} could not be inspected${said}`,
      { path: filePath, failures });
  }
  return verdict;
}

/**
 * What a file is, by its extension and its content: the one detection every
 * host runs. A host with no cartridges passes `new NoAdapters()` and
 * `new NoInvoker()`. Fails with a FileMediaError: NO_EXTENSION,
 * UNKNOWN_EXTENSION, FABRIC_UNAVAILABLE, NOT_FOUND, PERMISSION_DENIED, IO,
 * TWO_KINDS when two standing candidates are kinds no file is at once,
 * NOT_INSPECTED when a cartridge owning a candidate failed, or
 * INSPECTION_FAILED when no candidate stands or a definition's rules are
 * defective.
 * @param {string} filePath
 * @param {FabricRegistryClient} registry
 * @param {AdapterSource} adapters
 * @param {CartridgeAdapterInvoker} invoker
 * @returns {Promise<FileMedia>}
 */
async function detectFileMedia(filePath, registry, adapters, invoker) {
  const extension = lowercaseExtension(filePath);
  const candidates = await candidatesFor(filePath, extension, registry);
  const { size, content: bytes } = await readPrefix(filePath);
  const content = { bytes, whole: bytes.length === size };
  const verdict = await consult(filePath, candidates, adapters, invoker);
  const failed = reason => new FileMediaError(FileMediaErrorCodes.INSPECTION_FAILED,
    `Content inspection failed for ${filePath}: ${reason}`, { path: filePath, reason });
  let standing;
  try {
    standing = survivingCandidates(content, candidates, verdict);
  } catch (error) {
    if (error instanceof DefectiveRules) throw failed(error.message);
    throw error;
  }
  if (standing.refused) {
    const { first, second, proven } = standing.refused;
    const why = proven ? 'its bytes prove both' : 'nothing in its bytes proves either';
    throw new FileMediaError(FileMediaErrorCodes.TWO_KINDS,
      `${filePath} could be '${first}' or '${second}': ${why}, and no file is both`,
      { path: filePath, first: first.toString(), second: second.toString(), proven });
  }
  const survivors = standing.stand;
  if (survivors.length === 0) {
    throw failed(`its content is none of the ${candidates.length} media types the fabric declares for .${extension}`);
  }
  return new FileMedia(filePath, size, extension, candidates.map(c => c.urn.toString()), settle(survivors));
}

/**
 * What a file with this extension may be before its content is read: the
 * kinds its extension names, in the candidates' order, each read complete.
 * With no rules read and no cartridge asked, the model's rule keeps every base
 * (`bases_stand`). A file of the extension is one of them, and their join is
 * what it is by its name alone (`extensionType`); none of them is what it is
 * by its name.
 * @param {string} extension - Without its leading dot, any case
 * @param {FabricRegistryClient} registry
 * @returns {Promise<string[]>}
 */
async function extensionMedia(extension, registry) {
  return (await extensionKinds(extension, registry)).map(kind => kind.toString());
}

/**
 * What a file is by its extension alone, for a host without its bytes: the
 * join of the kinds its extension names (`extensionMedia`), the least type
 * that holds every one of them (`.txt` is
 * `media:enc=utf8;ext=txt;text=prose|pip-requirements`). A plan begins on it
 * only when every shape it may have, read complete, is a file type of the
 * fabric, as the planner admits a source (`MediaUrn.endsOn` over
 * `FabricRegistryClient.fileTypeBookends`); an extension whose join has a
 * shape that is no file type names no source, and is refused naming its kinds
 * (NAMES_NO_SOURCE): `.ts`, TypeScript or a transport stream, joins to a type
 * one of whose shapes is UTF-8 text with `ext=ts`. A host with the file in
 * hand detects it (`detectFileMedia`) instead.
 * @param {string} extension - Without its leading dot, any case
 * @param {FabricRegistryClient} registry
 * @returns {Promise<MediaUrn>}
 */
async function extensionType(extension, registry) {
  const lowered = extension.toLowerCase();
  const kinds = await extensionKinds(lowered, registry);
  const join = MediaUrn.leastUpperBound(kinds);
  let bookends;
  try {
    bookends = await registry.fileTypeBookends();
  } catch (error) {
    if (!(error instanceof FabricRegistryError)) throw error;
    const filePath = `*.${lowered}`;
    throw new FileMediaError(FileMediaErrorCodes.FABRIC_UNAVAILABLE,
      `the type of ${filePath} cannot be told: ${error.message}`, { path: filePath, reason: error.message, error });
  }
  if (join.endsOn(bookends) !== null) return join;
  const named = kinds.map(kind => `'${kind.toString()}'`);
  const listed = named.length === 1
    ? named[0]
    : `one of ${named.slice(0, -1).join(', ')} and ${named[named.length - 1]}`;
  throw new FileMediaError(FileMediaErrorCodes.NAMES_NO_SOURCE,
    `a .${lowered} file names no source: by its extension alone it is ${listed}, ` +
    `whose join '${join.toString()}' has a shape that is no file type`,
    { extension: lowered, kinds, join });
}

/** The kinds an extension names that stand before its content is read (`extensionMedia`). */
async function extensionKinds(extension, registry) {
  const candidates = await candidatesFor(`*.${extension}`, extension.toLowerCase(), registry);
  const modelled = candidates.map(c => ({ urn: modelUrn(c.urn._urn), rules: DETECT_RULES.unruled }));
  return candidates.filter((_c, i) => model.stands(modelled, [], [], modelled[i])).map(c => c.urn);
}

// ===========================================================================
// Aliases (the DNS-analogue translation layer over URNs)
// ===========================================================================
//
// An alias is a first-class fabric definition: a short, contiguous,
// case-insensitive name that resolves to exactly one cap or media URN. This
// lightweight JS mirror provides the pure alias primitives (name rules,
// URN-vs-alias detection, target classification), the StoredAlias wire shape,
// and Manifest (de)serialization of the aliases map — the pieces the web UIs
// and LSP need to recognize and present aliases. Full registry-side alias
// resolution lives in the heavier mirrors (Rust/Go/Py/ObjC).

const ALIAS_TARGET_CAP = 'cap';
const ALIAS_TARGET_MEDIA = 'media';
const ALIAS_NAME_RE = /^[a-z0-9._-]+$/;

/**
 * A contiguous token "looks like a URN" iff it contains ':'. Every tagged URN
 * has the shape prefix:..., so the presence of ':' is the unambiguous
 * discriminator between a URN and an alias name.
 */
function tokenIsUrn(token) {
  return typeof token === 'string' && token.includes(':');
}

/** Complement of tokenIsUrn: a colon-free token is an alias candidate. */
function isAliasToken(token) {
  return !tokenIsUrn(token);
}

/**
 * The Unicode White_Space code points (Rust's `char::is_whitespace`): the set
 * every capdag implementation refuses in an alias name.
 */
const ALIAS_WHITE_SPACE = new Set([
  0x09, 0x0A, 0x0B, 0x0C, 0x0D, 0x20, 0x85, 0xA0, 0x1680,
  0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200A,
  0x2028, 0x2029, 0x202F, 0x205F, 0x3000,
]);

/**
 * Normalize and validate an alias name. Requires it non-empty, free of ':' (so
 * it can never look like a tagged URN) and of Unicode White_Space, then
 * lowercases `A`-`Z` (and no other character) and requires it to match
 * [a-z0-9._-]+. Returns the canonical lowercased name or throws — there is no
 * lenient path.
 */
function normalizeAliasName(name) {
  if (typeof name !== 'string' || name.length === 0) {
    throw new Error('alias name is empty');
  }
  if (name.includes(':')) {
    throw new Error(`alias name '${name}' contains ':' — aliases must never look like a tagged URN`);
  }
  if ([...name].some(ch => ALIAS_WHITE_SPACE.has(ch.codePointAt(0)))) {
    throw new Error(`alias name '${name}' contains whitespace`);
  }
  const lowered = name.replace(/[A-Z]/g, c => c.toLowerCase());
  if (!ALIAS_NAME_RE.test(lowered)) {
    throw new Error(`alias name '${name}' contains invalid characters; allowed: lowercase letters, digits, '.', '_', '-'`);
  }
  return lowered;
}

/**
 * Classify an alias target URN by prefix. Returns 'cap', 'media', or null
 * (not a cap/media URN).
 */
function classifyAliasTarget(target) {
  try {
    CapUrn.fromString(target);
    return ALIAS_TARGET_CAP;
  } catch (_) { /* not a cap URN */ }
  try {
    MediaUrn.fromString(target);
    return ALIAS_TARGET_MEDIA;
  } catch (_) { /* not a media URN */ }
  return null;
}

/**
 * Pick the display alias from a set of alias names that all target the same
 * URN: the SHORTEST name, ties broken alphabetically. Returns null for an
 * empty set.
 *
 * The ordering is total and deterministic: (length, name) lexicographic. So
 * `png` beats `png-image` (shorter), and between equal-length `a16` / `a09`
 * the alphabetical-smaller `a09` wins. Stable across processes for a given
 * alias set, which is what makes aliased UI/notation reproducible.
 *
 * Mirrors Rust select_display_alias.
 * @param {Iterable<string>} names
 * @returns {string|null}
 */
function selectDisplayAlias(names) {
  let best = null;
  for (const name of names) {
    if (
      best === null ||
      name.length < best.length ||
      (name.length === best.length && name < best)
    ) {
      best = name;
    }
  }
  return best;
}

/**
 * The published wire/cache shape of a single fabric alias. Mirrors
 * fabric/alias.schema.json: { name, target, version }.
 */
class StoredAlias {
  constructor(name, target, version) {
    this.name = name;
    this.target = target;
    this.version = version;
  }
  toJSON() {
    return { name: this.name, target: this.target, version: this.version };
  }
  static fromJSON(obj) {
    return new StoredAlias(obj.name, obj.target, obj.version);
  }
}

// ===========================================================================
// Dims (the axes definitions are built along)
// ===========================================================================
//
// A dim (a language, a file type, a quantisation, …) is a fabric definition
// like a cap, a media def or an alias: published on its own at
// `dims/<sha256-of-name>/<defver>.json` and pinned by a manifest's `dims`
// map. Its body says what the dim is and which values it may take, each with
// its own documentation.
//
// A cap or media definition names the dims it was built from, and the value
// chosen from each, in its `dims` (DimRef). Its own `documentation` is only
// what is specific to it; what a dim and a value mean is read from the dim.
// A reader shows both.

const DIM_NAME_RE = /^[a-z][a-z0-9-]*$/;
/** The keys of an entry of a definition's `dims`. */
const DIM_REF_KEYS = Object.freeze(['dim', 'value']);
/** The keys of a tag a dim value contributes. */
const DIM_TAG_KEYS = Object.freeze(['key', 'value']);
/** The keys of a dim value (fabric/dim.schema.json). */
const DIM_VALUE_KEYS = Object.freeze(['name', 'title', 'tags', 'documentation', 'media_type', 'extensions']);
/** The keys of a dim body (fabric/dim.schema.json). */
const DIM_KEYS = Object.freeze(['name', 'version', 'title', 'documentation', 'values']);

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * Whether `name` is a dim name: `^[a-z][a-z0-9-]*$`.
 * @param {string} name
 * @returns {boolean}
 */
function isDimName(name) {
  return typeof name === 'string' && DIM_NAME_RE.test(name);
}

/**
 * One dim a definition was built from, and the value chosen from it. The
 * entries of a definition's `dims`, in the order its source references them.
 *
 * Unknown fields are refused, as for arguments and outputs: a key this
 * library does not know would be dropped when the definition is written back
 * out, and the copy would no longer say what the registry said.
 */
class DimRef {
  /**
   * @param {string} dim - The dim's name
   * @param {string} value - The name of the value chosen from that dim
   */
  constructor(dim, value) {
    this.dim = dim;
    this.value = value;
  }

  toJSON() {
    return { dim: this.dim, value: this.value };
  }

  /** @returns {DimRef} */
  static fromJSON(json) {
    if (!isPlainObject(json)) {
      throw new Error(`a dim reference is an object, not ${JSON.stringify(json)}`);
    }
    refuseUnknownDefinitionKeys(json, DIM_REF_KEYS, 'dim reference');
    for (const key of DIM_REF_KEYS) {
      if (typeof json[key] !== 'string') {
        throw new Error(`dim reference is missing field \`${key}\``);
      }
    }
    return new DimRef(json.dim, json.value);
  }
}

/**
 * A definition's `dims` names each dim at most once, and only by dim and
 * value names. Returns why not, naming the offending entry, or null when it
 * holds.
 * @param {DimRef[]} dims
 * @returns {string|null}
 */
function checkDimRefs(dims) {
  const seen = new Set();
  for (const r of dims) {
    if (!isDimName(r.dim)) return `'${r.dim}' is not a dim name`;
    if (typeof r.value !== 'string' || r.value.length === 0) return `dim '${r.dim}' is named without a value`;
    if (seen.has(r.dim)) return `dim '${r.dim}' is named more than once`;
    seen.add(r.dim);
  }
  return null;
}

/**
 * A definition's `dims` as its JSON carries them: absent is none; otherwise
 * a list of dim references, each dim named once. `what` names the definition
 * in the error.
 * @returns {DimRef[]}
 */
function dimRefsFromJSON(json, what) {
  if (json === undefined) return [];
  if (!Array.isArray(json)) {
    throw new Error(`${what}: 'dims' is a list of dim references`);
  }
  const dims = json.map(d => DimRef.fromJSON(d));
  const wrong = checkDimRefs(dims);
  if (wrong !== null) throw new Error(`${what} dims: ${wrong}`);
  return dims;
}

/** A tag a dim value contributes to the URN of every definition built with it. `value` is `*` for a marker tag. */
class DimTag {
  constructor(key, value) {
    this.key = key;
    this.value = value;
  }

  toJSON() {
    return { key: this.key, value: this.value };
  }

  /** @returns {DimTag} */
  static fromJSON(json) {
    if (!isPlainObject(json)) throw new Error(`a dim tag is an object, not ${JSON.stringify(json)}`);
    refuseUnknownDefinitionKeys(json, DIM_TAG_KEYS, 'dim tag');
    for (const key of DIM_TAG_KEYS) {
      if (typeof json[key] !== 'string') throw new Error(`dim tag is missing field \`${key}\``);
    }
    return new DimTag(json.key, json.value);
  }
}

/** One value a dim may take. */
class StoredDimValue {
  /**
   * @param {string} name - The value's name, unique within the dim
   * @param {string} title - Display-friendly title of the value
   * @param {DimTag[]} tags - The tags the value contributes; at least one
   * @param {string|null} documentation - Markdown documentation of what choosing this value means
   * @param {string|null} mediaType - The MIME media type the value gives the media defs built with it
   * @param {string[]} extensions - The file extensions the value gives the media defs built with it
   */
  constructor(name, title, tags, documentation = null, mediaType = null, extensions = []) {
    this.name = name;
    this.title = title;
    this.tags = tags;
    this.documentation = documentation;
    this.media_type = mediaType;
    this.extensions = extensions;
  }

  toJSON() {
    const result = { name: this.name, title: this.title, tags: this.tags.map(t => t.toJSON()) };
    if (this.documentation !== null) result.documentation = this.documentation;
    if (this.media_type !== null) result.media_type = this.media_type;
    if (this.extensions.length > 0) result.extensions = this.extensions;
    return result;
  }

  /** @returns {StoredDimValue} */
  static fromJSON(json) {
    if (!isPlainObject(json)) throw new Error(`a dim value is an object, not ${JSON.stringify(json)}`);
    refuseUnknownDefinitionKeys(json, DIM_VALUE_KEYS, 'dim value');
    for (const key of ['name', 'title']) {
      if (typeof json[key] !== 'string') throw new Error(`dim value is missing field \`${key}\``);
    }
    if (!Array.isArray(json.tags)) throw new Error(`dim value '${json.name}' is missing field \`tags\``);
    for (const key of ['documentation', 'media_type']) {
      if (json[key] !== undefined && typeof json[key] !== 'string') {
        throw new Error(`dim value '${json.name}': '${key}' is a string`);
      }
    }
    if (json.extensions !== undefined && !(Array.isArray(json.extensions) && json.extensions.every(e => typeof e === 'string'))) {
      throw new Error(`dim value '${json.name}': 'extensions' is a list of strings`);
    }
    return new StoredDimValue(json.name, json.title, json.tags.map(t => DimTag.fromJSON(t)),
      json.documentation === undefined ? null : json.documentation,
      json.media_type === undefined ? null : json.media_type,
      json.extensions === undefined ? [] : [...json.extensions]);
  }
}

const DimErrorCodes = Object.freeze({
  INVALID_NAME: 'InvalidName',
  NO_VALUES: 'NoValues',
  DUPLICATE_VALUE: 'DuplicateValue',
  VALUE_WITHOUT_TAGS: 'ValueWithoutTags',
});

/** Why a dim body is not one this library can hold. */
class DimError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'DimError';
    this.code = code;
  }
}

/**
 * Stored dim definition. Mirrors fabric/dim.schema.json on the wire and is
 * the body published at `dims/<sha256-of-name>/<defver>.json`.
 */
class StoredDim {
  /**
   * @param {string} name - The dim's name, unique across the snapshot
   * @param {number} version - Per-definition version; dims exist only in the versioned regime
   * @param {string} title - Display-friendly title of the dim
   * @param {string} documentation - Markdown documentation of what the dim is
   * @param {StoredDimValue[]} values - The values the dim may take, in the order the dim declares them
   */
  constructor(name, version, title, documentation, values) {
    this.name = name;
    this.version = version;
    this.title = title;
    this.documentation = documentation;
    this.values = values;
  }

  /**
   * The value named `name`, if the dim declares it.
   * @returns {StoredDimValue|null}
   */
  value(name) {
    return this.values.find(v => v.name === name) || null;
  }

  /**
   * Hold the body to what dim.schema.json says beyond its field types: a
   * dim name, at least one value, value names unique, every value with a tag.
   * @throws {DimError}
   */
  validate() {
    if (!isDimName(this.name)) {
      throw new DimError(DimErrorCodes.INVALID_NAME,
        `dim name '${this.name}' is not a dim name (lowercase letters, digits and '-', starting with a letter)`);
    }
    if (this.values.length === 0) {
      throw new DimError(DimErrorCodes.NO_VALUES, `dim '${this.name}' declares no values`);
    }
    const seen = new Set();
    for (const v of this.values) {
      if (seen.has(v.name)) {
        throw new DimError(DimErrorCodes.DUPLICATE_VALUE, `dim '${this.name}' declares value '${v.name}' more than once`);
      }
      seen.add(v.name);
      if (v.tags.length === 0) {
        throw new DimError(DimErrorCodes.VALUE_WITHOUT_TAGS, `dim '${this.name}' value '${v.name}' contributes no tag`);
      }
    }
  }

  toJSON() {
    return {
      name: this.name,
      version: this.version,
      title: this.title,
      documentation: this.documentation,
      values: this.values.map(v => v.toJSON()),
    };
  }

  /**
   * Read a dim body, refusing a field this library does not know.
   * @returns {StoredDim}
   */
  static fromJSON(json) {
    if (!isPlainObject(json)) throw new Error(`a dim is an object, not ${JSON.stringify(json)}`);
    refuseUnknownDefinitionKeys(json, DIM_KEYS, 'dim');
    for (const key of ['name', 'title', 'documentation']) {
      if (typeof json[key] !== 'string') throw new Error(`dim is missing field \`${key}\``);
    }
    if (!Number.isInteger(json.version) || json.version < 0) {
      throw new Error(`dim '${json.name}' has no whole \`version\``);
    }
    if (!Array.isArray(json.values)) throw new Error(`dim '${json.name}' is missing field \`values\``);
    return new StoredDim(json.name, json.version, json.title, json.documentation,
      json.values.map(v => StoredDimValue.fromJSON(v)));
  }
}

/**
 * A versioned registry snapshot. Mirrors fabric/manifest.schema.json:
 * { version, previous, caps, media, aliases, dims } where each map is
 * name/urn -> defver. `dims` is required: every dim a cap or media def of
 * the snapshot names is in it, and a manifest without it is not one this
 * library reads.
 */
class Manifest {
  constructor(version, previous, caps = {}, media = {}, aliases = {}, dims = {}) {
    this.version = version;
    this.previous = previous;
    this.caps = caps;
    this.media = media;
    this.aliases = aliases;
    this.dims = dims;
  }
  static empty(version) {
    return new Manifest(version, Math.max(0, version - 1), {}, {}, {}, {});
  }
  toJSON() {
    return {
      version: this.version,
      previous: this.previous,
      caps: this.caps,
      media: this.media,
      aliases: this.aliases,
      dims: this.dims,
    };
  }
  static fromJSON(obj) {
    if (!isPlainObject(obj.dims)) {
      throw new Error(`manifest v${obj.version} has no 'dims' map`);
    }
    return new Manifest(
      obj.version,
      obj.previous,
      obj.caps || {},
      obj.media || {},
      obj.aliases || {},
      { ...obj.dims },
    );
  }
}

export {
  // Registry trust vocabulary — one verdict per registry, shared by every
  // cartridge that claims provenance from it.
  RegistryVerdict,
  RegistryVerdictState,
  ChainFailureReason,
  REGISTRY_VERDICT_STATES,
  CHAIN_FAILURE_REASONS,
  registryVerdictStateForChainFailure,
  registryVerdictPermitsAttachment,
  registryVerdictIsTrustFailure,
  registryVerdictIsTransient,
  RegistryRemedy,
  registryVerdictRemedy,
  MANIFEST_SIG_FORMAT,
  CHARTER_SIG_FORMAT,
  RELEASE_KEY_CERT_FORMAT,
  ALIAS_TARGET_CAP,
  ALIAS_TARGET_MEDIA,
  tokenIsUrn,
  isAliasToken,
  normalizeAliasName,
  classifyAliasTarget,
  selectDisplayAlias,
  StoredAlias,
  Manifest,
  // Dims
  isDimName,
  checkDimRefs,
  DimRef,
  DimTag,
  StoredDimValue,
  StoredDim,
  DimError,
  DimErrorCodes,
  CapUrn,
  CapKind,
  CapEffect,
  CapUrnBuilder,
  CapMatcher,
  CapQuery,
  MatchGrade,
  gradeIsGuaranteed,
  CapUrnError,
  ErrorCodes,
  // The tagged-urn vocabulary a cap-tag is written in.
  Constraint,
  TaggedUrn,
  MediaUrn,
  MediaUrnError,
  MediaUrnErrorCodes,
  Cap,
  CapGroup,
  CapManifest,
  CapArg,
  CapOutput,
  OUTPUT_CARRIES_INPUT,
  ArgSource,
  RegisteredBy,
  createCap,
  createCapWithDescription,
  createCapWithMetadata,
  createCapWithDescriptionAndMetadata,
  ValidationError,
  InputValidator,
  OutputValidator,
  CapValidator,
  validateCapArgs,
  validateCapOutputs,
  validateCapDefinition,
  isValidDefinitionName,
  ManifestLoadError,
  advertisedCapGroups,
  identityCap,
  RESERVED_CLI_FLAGS,
  MediaDef,
  MediaDefError,
  MediaDefErrorCodes,
  MediaDefRefusal,
  resolveMediaUrn,
  getProfileURL,
  MEDIA_STRING,
  MEDIA_PLAIN_TEXT,
  MEDIA_INTEGER,
  MEDIA_NUMBER,
  MEDIA_BOOLEAN,
  MEDIA_OBJECT,
  // List types
  MEDIA_LIST,
  MEDIA_STRING_LIST as MEDIA_TEXTABLE_LIST,
  MEDIA_STRING_LIST,
  MEDIA_INTEGER_LIST,
  MEDIA_NUMBER_LIST,
  MEDIA_BOOLEAN_LIST,
  MEDIA_OBJECT_LIST,
  MEDIA_IDENTITY,
  MEDIA_VOID,
  MEDIA_PNG,
  MEDIA_JPEG,
  MEDIA_GIF,
  MEDIA_BMP,
  MEDIA_TIFF,
  MEDIA_WEBP,
  MEDIA_AUDIO,
  MEDIA_IMAGE,
  MEDIA_DOCUMENT,
  MEDIA_MP3,
  MEDIA_WAV,
  MEDIA_FLAC,
  MEDIA_OGG,
  MEDIA_AAC,
  MEDIA_M4A,
  MEDIA_AIFF,
  MEDIA_OPUS,
  MEDIA_VIDEO,
  MEDIA_MP4,
  MEDIA_MOV,
  MEDIA_WEBM,
  MEDIA_MKV,
  // Document types (PRIMARY naming)
  MEDIA_PDF,
  MEDIA_EPUB,
  // Text format types (PRIMARY naming)
  MEDIA_MD,
  MEDIA_TXT,
  MEDIA_RST,
  MEDIA_LOG,
  MEDIA_HTML,
  MEDIA_XML,
  MEDIA_JSON,
  MEDIA_JSON_SCHEMA,
  MEDIA_YAML,
  // Format-specific variants
  MEDIA_JSON_VALUE,
  MEDIA_JSON_RECORD,
  MEDIA_JSON_LIST,
  MEDIA_JSON_LIST_RECORD,
  MEDIA_YAML_VALUE,
  MEDIA_YAML_RECORD,
  MEDIA_YAML_LIST,
  MEDIA_YAML_LIST_RECORD,
  MEDIA_CSV,
  MEDIA_CSV_LIST,
  MEDIA_MODEL_SPEC,
  MEDIA_MODEL_REPO,
  MEDIA_MODEL_DIM,
  MEDIA_DECISION,
  MEDIA_TEXTABLE_PAGE,
  // Semantic output types - model management
  MEDIA_DOWNLOAD_OUTPUT,
  MEDIA_LIST_OUTPUT,
  MEDIA_STATUS_OUTPUT,
  MEDIA_CONTENTS_OUTPUT,
  MEDIA_AVAILABILITY_OUTPUT,
  MEDIA_PATH_OUTPUT,
  // Semantic output types - inference
  MEDIA_EMBEDDING_VECTOR,
  MEDIA_IMAGE_DESCRIPTION,
  MEDIA_TRANSCRIPT_OUTPUT,
  // File path type — single URN; cardinality lives on is_sequence.
  MEDIA_FILE_PATH,
  MEDIA_MLX_MODEL_PATH,
  // HF token and model search types
  MEDIA_HF_TOKEN,
  MEDIA_MODEL_ARCH_LIST,
  MEDIA_MODEL_SEARCH_REQUEST,
  MEDIA_MODEL_SEARCH_RESPONSE,
  MEDIA_MODEL_FILTER_RESOLUTION,
  // Collection types
  MEDIA_COLLECTION,
  MEDIA_COLLECTION_LIST,
  MEDIA_ADAPTER_SELECTION,
  // Fabric registry lookup wire types
  MEDIA_CAP_URN,
  MEDIA_MEDIA_URN,
  MEDIA_FABRIC_DEFVER,
  MEDIA_CAP_DEFINITION,
  MEDIA_MEDIA_DEFINITION,
  // Standard cap URN constants
  CAP_IDENTITY,
  CAP_ADAPTER_SELECTION,
  CAP_LOOKUP_CAP_FABRIC,
  CAP_LOOKUP_MEDIA_DEF_FABRIC,
  // Cap execution result
  CapResult,
  // Unified argument type
  CapArgumentValue,
  // Standard cap URN builders
  llmGenerateTextUrn,
  renderPageImageUrn,
  formatConversionUrn,
  allFormatConversionPaths,
  MEDIA_YAML_CONTENT,
  MEDIA_JSON_CONTENT,
  mediaUrnForType,
  modelAvailabilityUrn,
  modelPathUrn,
  CapFabEdge,
  CapFabStats,
  CapFab,
  StdinSource,
  StdinSourceKind,
  // Cartridge Repository
  CartridgeCapSummary,
  CartridgeInfo,
  CartridgeSuggestion,
  CartridgeRepoCache,
  CartridgeRepoClient,
  CartridgeRepoServer,
  CartridgeChannel,
  // Bifaci — cartridge attachment & runtime identity
  CartridgeAttachmentErrorKind,
  CartridgeAttachmentError,
  CartridgeRuntimeStats,
  InstalledCartridgeRecord,
  // Host-compatibility resolution
  hostPlatform,
  CompatStatus,
  primaryPackage,
  CartridgeCompatibilityResolution,
  // Build-env registry identity
  registryUrlFromBuildEnv,
  // Cartridge discovery
  CartridgeInstallSource,
  CartridgeJsonErrorKind,
  CartridgeJsonError,
  CartridgeJson,
  hashCartridgeDirectory,
  DiscoveryIdentity,
  DiscoveredCartridge,
  probeCartridgeCapGroups,
  discoverCartridges,
  // A cartridge's own log
  CARTRIDGE_LOG_LEVEL_ENV,
  cartridgeAdmission,
  newestVersionDir,
  // Registry charters
  CHARTER_FORMAT,
  CHARTER_FILE,
  CHARTER_SIG_FILE,
  DEV_SLUG,
  RegistryKind,
  CharterErrorKind,
  CharterError,
  Charter,
  fetchCharter,
  readStoredCharter,
  storedCharterFor,
  RegistryFolder,
  isRegistrySlug,
  isExperimentId,
  // Machine notation
  MachineSyntaxError,
  MachineSyntaxErrorCodes,
  MachineAbstractionError,
  MachineAbstractionErrorCodes,
  UndecidedMember,
  SYNTAX_CAP_HEADER,
  SYNTAX_MACHINE_HEADER,
  SYNTAX_WIRING,
  RESERVED_NODE_NAMES,
  parseSyntax,
  decodeConstant,
  constantText,
  constantsEqual,
  constantToJSON,
  StepPolicy,
  ON_ERROR_FAIL,
  ON_ERROR_ABSENT,
  MAX_RETRY,
  mintStepToken,
  BindingSource,
  EdgeAssignmentBinding,
  EdgeOutput,
  MachineEdge,
  NodeBijection,
  MachineStrand,
  Machine,
  SCOPE_ROOT,
  CyclicSteps,
  StepPlacement,
  IterationStructure,
  iterationOf,
  compareMediaUrns,
  compareCapUrns,
  validationViolation,
  CapDefinitions,
  MatchFailure,
  matchSourcesToArgs,
  resolvePreInterned,
  resolveNamedWirings,
  MachineSourceError,
  MachineSource,
  NoMachineSource,
  FileMachineSource,
  MapMachineSource,
  fileMachineId,
  IncludedMachine,
  includedMachineOf,
  parseMachine,
  machineFromCapPath,
  parseMachineWithAST,
  NOTATION_FORMAT_BRACKETED,
  NOTATION_FORMAT_LINE_BASED,
  // The fabric registry
  FabricRegistryClient,
  FabricRegistryError,
  FabricRegistryErrorCodes,
  // What a file is
  MAX_CONTENT_INSPECTION_BYTES,
  FileMediaError,
  FileMediaErrorCodes,
  AdapterSource,
  NoAdapters,
  CartridgeAdapterInvoker,
  NoInvoker,
  FileMedia,
  detectFileMedia,
  extensionMedia,
  extensionType,
  survivingCandidates,
  settle,
  primaryMedia,
};

// Unified configurable planner vocabulary (mirrors Rust plan_space.rs and the
// PlanMachines/DiscoverConvergentTargets proto surface).
export {
  PlanStateError,
  ConvergencePresence,
  ConvergenceLocation,
  ConvergenceMechanism,
  ConvergenceArity,
  DivergencePresence,
  DivergenceLocation,
  RankPolicy,
  PlanMode,
  PlanRequest,
  parsePlanApex,
  parsePlanProfile,
  parsePlanCost,
  parsePlanCandidate,
  parsePlanCandidates,
  parseConvergentTarget,
  parseConvergentTargets,
} from './planner.js';
