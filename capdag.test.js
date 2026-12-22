// Cap URN JavaScript Test Suite
// Tests mirror Rust test numbering (TEST###) for cross-language tracking.
// All implementations (Rust, Go, JS, ObjC, Python) must pass these identically.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TaggedUrn, Constraint } from 'tagged-urn';
import * as plannerNS from './planner.js';
import { ASSURANCE } from './formal/index.js';
import {
  CapUrn, CapKind, CapEffect, CapUrnBuilder, CapMatcher, CapQuery, MatchGrade, CapUrnError, ErrorCodes,
  MediaUrn, MediaUrnError, MediaUrnErrorCodes,
  Cap, CapGroup, CapManifest, MediaDef, MediaDefError, MediaDefErrorCodes,
  resolveMediaUrn, InputValidator, OutputValidator,
  CartridgeInfo, CartridgeCapSummary, CartridgeSuggestion, CartridgeRepoClient, CartridgeRepoServer,
  hostPlatform, CompatStatus, primaryPackage, CartridgeCompatibilityResolution,
  registryUrlFromBuildEnv,
  CartridgeInstallSource, Charter, CharterError, CharterErrorKind, RegistryKind, RegistryFolder,
  fetchCharter, readStoredCharter, storedCharterFor, DEV_SLUG, CHARTER_FILE, CHARTER_SIG_FILE,
  CartridgeJson, CartridgeJsonError, CartridgeJsonErrorKind, hashCartridgeDirectory,
  DiscoveryIdentity, DiscoveredCartridge, discoverCartridges, cartridgeAdmission, newestVersionDir,
  probeCartridgeCapGroups, CARTRIDGE_LOG_LEVEL_ENV,
  CartridgeAttachmentErrorKind, CartridgeChannel,
  RegistryVerdict, RegistryVerdictState, ChainFailureReason,
  REGISTRY_VERDICT_STATES, CHAIN_FAILURE_REASONS,
  registryVerdictStateForChainFailure, registryVerdictPermitsAttachment,
  registryVerdictIsTrustFailure, registryVerdictIsTransient,
  RegistryRemedy, registryVerdictRemedy,
  MANIFEST_SIG_FORMAT, CHARTER_SIG_FORMAT, RELEASE_KEY_CERT_FORMAT,
  CapFabEdge, CapFabStats, CapFab,
  StdinSource, StdinSourceKind,
  CapArgumentValue, CapArg, CapOutput, OUTPUT_CARRIES_INPUT, ArgSource, validateCapArgs, validateCapOutputs,
  validateCapDefinition, isValidDefinitionName, ManifestLoadError, advertisedCapGroups, identityCap, ValidationError,
  llmGenerateTextUrn, modelAvailabilityUrn, modelPathUrn,
  FabricRegistryClient, FabricRegistryError, FabricRegistryErrorCodes,
  MEDIA_STRING, MEDIA_INTEGER, MEDIA_NUMBER, MEDIA_BOOLEAN,
  MEDIA_OBJECT, MEDIA_STRING_LIST, MEDIA_INTEGER_LIST,
  MEDIA_NUMBER_LIST, MEDIA_BOOLEAN_LIST, MEDIA_OBJECT_LIST,
  MEDIA_CSV, MEDIA_JSON_LIST, MEDIA_TEXTABLE_PAGE,
  MEDIA_IDENTITY, MEDIA_VOID, MEDIA_PNG, MEDIA_AUDIO, MEDIA_WAV, MEDIA_VIDEO,
  MEDIA_IMAGE, MEDIA_DOCUMENT,
  MEDIA_PDF, MEDIA_EPUB, MEDIA_MD, MEDIA_TXT, MEDIA_RST, MEDIA_LOG,
  MEDIA_HTML, MEDIA_XML, MEDIA_JSON, MEDIA_YAML, MEDIA_JSON_SCHEMA,
  MEDIA_MODEL_SPEC, MEDIA_AVAILABILITY_OUTPUT, MEDIA_PATH_OUTPUT,
  MEDIA_PLAIN_TEXT,
  MEDIA_FILE_PATH,
  MEDIA_COLLECTION, MEDIA_COLLECTION_LIST,
  MEDIA_DECISION,
  CAP_IDENTITY,
  ALIAS_TARGET_CAP, ALIAS_TARGET_MEDIA,
  tokenIsUrn, isAliasToken, normalizeAliasName, classifyAliasTarget,
  selectDisplayAlias,
  StoredAlias, Manifest,
  DimRef, StoredDim,
  CapDefinitions,
  parseMachine,
  machineFromCapPath,
  MachineAbstractionError, MachineAbstractionErrorCodes, MachineSyntaxError, MachineSyntaxErrorCodes,
  allFormatConversionPaths, formatConversionUrn,
} from './capdag.js';
import * as capdagModule from './capdag.js';

const {
  FileMediaError, FileMediaErrorCodes, AdapterSource, NoAdapters, CartridgeAdapterInvoker, NoInvoker,
  detectFileMedia, extensionMedia, extensionType, survivingCandidates, settle, primaryMedia, validationViolation,
} = capdagModule;

const here = path.dirname(fileURLToPath(import.meta.url));

// ============================================================================
// Test utilities
// ============================================================================

let passCount = 0;
let failCount = 0;

function assert(condition, message) {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

function assertEqual(actual, expected, message) {
  if (actual !== expected) {
    throw new Error(`Assertion failed: ${message}. Expected: ${JSON.stringify(expected)}, Actual: ${JSON.stringify(actual)}`);
  }
}

function assertThrows(fn, expectedErrorCode, message) {
  try {
    fn();
    throw new Error(`Expected error but function succeeded: ${message}`);
  } catch (error) {
    if (error.message && error.message.startsWith('Expected error but function succeeded')) {
      throw error;
    }
    if (error instanceof CapUrnError && error.code === expectedErrorCode) {
      return; // Expected error
    }
    throw new Error(`Expected CapUrnError with code ${expectedErrorCode} but got: [code=${error.code}] ${error.message}`);
  }
}

/**
 * A refusal: the call must throw, and its message must match. Distinct from
 * `assertThrows`, which is specific to `CapUrnError` codes — asserting only
 * "it threw" would pass on a typo in the very message the refusal exists to
 * state.
 */
function assertRefuses(fn, pattern, message) {
  let thrown = null;
  try {
    fn();
  } catch (error) {
    thrown = error;
  }
  if (thrown === null) {
    throw new Error(`Expected a refusal but the call succeeded: ${message || pattern}`);
  }
  if (!pattern.test(thrown.message)) {
    throw new Error(`Expected a refusal matching ${pattern} but got: ${thrown.message}`);
  }
}

function assertThrowsMediaUrn(fn, expectedErrorCode, message) {
  try {
    fn();
    throw new Error(`Expected error but function succeeded: ${message}`);
  } catch (error) {
    if (error.message && error.message.startsWith('Expected error but function succeeded')) {
      throw error;
    }
    if (error instanceof MediaUrnError && error.code === expectedErrorCode) {
      return;
    }
    throw new Error(`Expected MediaUrnError with code ${expectedErrorCode} but got: [code=${error.code}] ${error.message}`);
  }
}

function assertThrowsMessage(fn, expectedMessage, message) {
  try {
    fn();
  } catch (error) {
    assert(
      typeof error.message === 'string' && error.message.includes(expectedMessage),
      `${message}: expected error containing ${JSON.stringify(expectedMessage)}, got ${JSON.stringify(error.message)}`
    );
    return;
  }
  throw new Error(`Assertion failed: ${message}: expected function to throw`);
}

function runTest(name, fn) {
  try {
    const result = fn();
    if (result && typeof result.then === 'function') {
      return result.then(() => {
        passCount++;
        console.log(`  PASS ${name}`);
      }).catch(err => {
        failCount++;
        console.log(`  FAIL ${name}: ${err.message}`);
      });
    }
    passCount++;
    console.log(`  PASS ${name}`);
  } catch (err) {
    failCount++;
    console.log(`  FAIL ${name}: ${err.message}`);
  }
  return null;
}

/**
 * Helper function to build test URNs with required in/out media URNs.
 * Uses MEDIA_VOID for in and MEDIA_OBJECT for out, matching the
 * Rust reference test_urn helper: test_urn(tags) => cap:in="media:void";{tags};out="media:enc=utf8;record"
 */
// TEST6204: Urn
function test6204_Urn(tags) {
  if (!tags || tags === '') {
    return `cap:in="${MEDIA_VOID}";out="${MEDIA_OBJECT}"`;
  }
  return `cap:in="${MEDIA_VOID}";${tags};out="${MEDIA_OBJECT}"`;
}

// Helper to create a Cap for testing
function makeCap(urnString, title) {
  const capUrn = CapUrn.fromString(urnString);
  return new Cap(capUrn, title, ['test'], title);
}

// Helper to create caps with specific in/out media URNs for graph testing
function makeGraphCap(inUrn, outUrn, title) {
  const urnString = `cap:in="${inUrn}";convert;out="${outUrn}"`;
  const capUrn = CapUrn.fromString(urnString);
  return new Cap(capUrn, title, ['convert'], title);
}

// ============================================================================
// cap_urn.rs: TEST001-TEST050, TEST890-TEST891
// ============================================================================

// TEST1: Test that cap URN is created with tags parsed correctly and direction specs accessible
function test001_capUrnCreation() {
  const cap = CapUrn.fromString(test6204_Urn('generate;ext=pdf;target=thumbnail'));
  assert(cap.hasMarkerTag('generate'), 'Should get op tag');
  assertEqual(cap.exactValue('target'), 'thumbnail', 'Should get target tag');
  assertEqual(cap.exactValue('ext'), 'pdf', 'Should get ext tag');
  assertEqual(cap.getInSpec(), MEDIA_VOID, 'Should get inSpec');
  assertEqual(cap.getOutSpec(), MEDIA_OBJECT, 'Should get outSpec');
}

// TEST2: Test that missing 'in' or 'out' defaults to media: wildcard
function test002_directionSpecsRequired() {
  const missingIn = CapUrn.fromString('cap:in=media:;out=media:void;test');
  assertEqual(missingIn.getInSpec(), MEDIA_IDENTITY, 'Missing in should default to media:');
  assertEqual(missingIn.getOutSpec(), MEDIA_VOID, 'Explicit out should be preserved');

  const missingOut = CapUrn.fromString('cap:in=media:void;out=media:;test');
  assertEqual(missingOut.getInSpec(), MEDIA_VOID, 'Explicit in should be preserved');
  assertEqual(missingOut.getOutSpec(), MEDIA_IDENTITY, 'Missing out should default to media:');
}

// TEST3: Test that direction specs must match exactly, different in/out types don't match, wildcard matches any
function test003_directionMatching() {
  const cap = CapUrn.fromString(test6204_Urn('generate'));
  const request = CapUrn.fromString(test6204_Urn('generate'));
  assert(cap.accepts(request), 'Same direction specs should match');

  // Different direction should not match
  const requestDiff = CapUrn.fromString('cap:in="media:enc=utf8";generate;out="media:enc=utf8;record"');
  assert(!cap.accepts(requestDiff), 'Different inSpec should not match');

  // A pattern that leaves both sides open asks nothing of them: it fits the
  // cap whatever it takes and gives (capdag/formal, Query.ofPattern). As a
  // CANDIDATE the same URN does not serve a request that needs the record: a
  // media: output guarantees nothing.
  const wildcardCap = CapUrn.fromString('cap:in=*;generate;out=*');
  assert(wildcardCap.accepts(request), 'an open pattern fits a cap whatever it takes and gives');
  assert(!wildcardCap.isDispatchable(request), 'a media: output does not promise the record the request needs');
  assert(!wildcardCap.isEquivalent(request), 'fitting a pattern is not being the same cap');
}

// TEST4: Test that unquoted keys and values are normalized to lowercase
function test004_unquotedValuesLowercased() {
  const cap = CapUrn.fromString('cap:ext=pdf;generate;in=media:void;out="media:enc=utf8;record"');
  assert(cap.hasMarkerTag('generate'), 'Unquoted value should be lowercased');
  assertEqual(cap.exactValue('ext'), 'pdf', 'Unquoted value should be lowercased');
  assertEqual(cap.exactValue('EXT'), 'pdf', 'Key lookup should be case-insensitive');
}

// TEST5: Test that quoted values preserve case while unquoted are lowercased
function test005_quotedValuesPreserveCase() {
  const cap = CapUrn.fromString('cap:in="media:void";key="HelloWorld";out="media:void"');
  assertEqual(cap.exactValue('key'), 'HelloWorld', 'Quoted value should preserve case');
}

// TEST6: Test that quoted values can contain special characters (semicolons, equals, spaces)
function test006_quotedValueSpecialChars() {
  const cap = CapUrn.fromString('cap:in="media:void";key="val;ue=with spaces";out="media:void"');
  assertEqual(cap.exactValue('key'), 'val;ue=with spaces', 'Quoted value should preserve special chars');
}

// TEST7: Test that escape sequences in quoted values (\" and \\) are parsed correctly
function test007_quotedValueEscapeSequences() {
  const s = String.raw`cap:in="media:void";key="val\"ue\\test";out="media:void"`;
  const cap = CapUrn.fromString(s);
  assertEqual(cap.exactValue('key'), 'val"ue\\test', 'Escaped quote and backslash should be unescaped');
}

// TEST8: Test that mixed quoted and unquoted values in same URN parse correctly
function test008_mixedQuotedUnquoted() {
  const cap = CapUrn.fromString('cap:a=simple;b="Quoted";in="media:void";out="media:void"');
  assertEqual(cap.exactValue('a'), 'simple', 'Unquoted value should be lowercase');
  assertEqual(cap.exactValue('b'), 'Quoted', 'Quoted value should preserve case');
}

// TEST9: Test that unterminated quote produces UnterminatedQuote error
function test009_unterminatedQuoteError() {
  let threw = false;
  try {
    CapUrn.fromString('cap:in="media:void";key="unterminated;out="media:void"');
  } catch (e) {
    if (e instanceof CapUrnError) {
      threw = true;
    }
  }
  assert(threw, 'Unterminated quote should produce CapUrnError');
}

// TEST10: Test that invalid escape sequences (like \n, \x) produce InvalidEscapeSequence error
function test010_invalidEscapeSequenceError() {
  let threw = false;
  try {
    const s = String.raw`cap:in="media:void";key="hello\x";out="media:void"`;
    CapUrn.fromString(s);
  } catch (e) {
    if (e instanceof CapUrnError) {
      threw = true;
    }
  }
  assert(threw, 'Invalid escape sequence should produce CapUrnError');
}

// TEST11: Test that serialization uses smart quoting (no quotes for simple lowercase, quotes for special chars/uppercase)
function test011_serializationSmartQuoting() {
  const cap = CapUrn.fromString('cap:a=simple;b="Has Space";in="media:void";out="media:void"');
  const s = cap.toString();
  // simple lowercase should not be quoted, "Has Space" should be quoted
  assert(s.includes('a=simple'), 'Simple value should not be quoted');
  assert(s.includes('b="Has Space"'), 'Value with space should be quoted');
}

// TEST12: Test that simple cap URN round-trips (parse -> serialize -> parse equals original)
function test012_roundTripSimple() {
  const original = CapUrn.fromString(test6204_Urn('generate;ext=pdf'));
  const serialized = original.toString();
  const reparsed = CapUrn.fromString(serialized);
  assert(original.equals(reparsed), 'Simple round-trip should produce equal URN');
}

// TEST13: Test that quoted values round-trip preserving case and spaces
function test013_roundTripQuoted() {
  const original = CapUrn.fromString('cap:in="media:void";key="HelloWorld";out="media:void"');
  const serialized = original.toString();
  const reparsed = CapUrn.fromString(serialized);
  assert(original.equals(reparsed), 'Quoted round-trip should produce equal URN');
  assertEqual(reparsed.exactValue('key'), 'HelloWorld', 'Quoted value should survive round-trip');
}

// TEST14: Test that escape sequences round-trip correctly
function test014_roundTripEscapes() {
  const s = String.raw`cap:in="media:void";key="val\"ue\\test";out="media:void"`;
  const original = CapUrn.fromString(s);
  const serialized = original.toString();
  const reparsed = CapUrn.fromString(serialized);
  assert(original.equals(reparsed), 'Escape round-trip should produce equal URN');
  assertEqual(reparsed.exactValue('key'), 'val"ue\\test', 'Escaped value should survive round-trip');
}

// TEST15: Test that cap: prefix is required and case-insensitive
function test015_capPrefixRequired() {
  let refused = null;
  try {
    CapUrn.fromString('in="media:void";out="media:void";generate');
  } catch (e) {
    refused = e;
  }
  assert(refused instanceof CapUrnError, 'Should require cap: prefix');
  assertThrows(
    () => CapUrn.fromString('media:generate'),
    ErrorCodes.MISSING_CAP_PREFIX,
    'A URN of another prefix is no cap'
  );
  // Valid cap: prefix should work
  const cap = CapUrn.fromString(test6204_Urn('generate'));
  assert(cap.hasMarkerTag('generate'), 'Should parse with valid cap: prefix');
  // Case-insensitive prefix
  const cap2 = CapUrn.fromString('CAP:in="media:void";out="media:record";generate');
  assert(cap2.hasMarkerTag('generate'), 'Should parse with an upper-case CAP: prefix');
}

// TEST16: Test that trailing semicolon is equivalent (same hash, same string, matches)
function test016_trailingSemicolonEquivalence() {
  const cap1 = CapUrn.fromString(test6204_Urn('generate;ext=pdf'));
  const cap2 = CapUrn.fromString(test6204_Urn('generate;ext=pdf') + ';');
  assert(cap1.equals(cap2), 'With/without trailing semicolon should be equal');
  assertEqual(cap1.toString(), cap2.toString(), 'Canonical forms should match');
}

// TEST939: The canonical form drops `in=media:` and `out=media:` segments. Every spelling of "the same cap with wildcard in/out" collapses to one byte-identical canonical string. This is the contract that makes registry lookups work: the cap-publisher hashes `<canonical-urn>` to compute the cache key, and every language port (Rust, Go, Python, JS, ObjC) must agree on the canonical form for cross-language lookups to land on the same key. A regression that emitted the wildcard segments would silently move the published cap to a different SHA-256 bucket, 404'ing every reader that hashes the canonical form.
function test939_capUrnCanonicalFormDropsWildcardInOut() {
  const canonical = 'cap:decimate-sequence';
  const variants = [
    'cap:decimate-sequence',
    'cap:decimate-sequence;in=media:;out=media:',
    'cap:in=media:;out=media:;decimate-sequence',
    'cap:in=media:;decimate-sequence;out=media:',
  ];
  for (const v of variants) {
    const parsed = CapUrn.fromString(v);
    assertEqual(
      parsed.toString(),
      canonical,
      `input ${JSON.stringify(v)} canonicalized to ${JSON.stringify(parsed.toString())}, expected ${JSON.stringify(canonical)} — wildcard in/out segments must be elided so the registry SHA-256 key is stable across input spellings`
    );
  }
  assertThrows(
    () => CapUrn.fromString('cap:in=media:;out=media:'),
    ErrorCodes.ILLEGAL_DECLARATION,
    'declared top-to-top cap must be rejected as inadmissible'
  );

  const identity = CapUrn.fromString('cap:effect=none');
  assertEqual(identity.toString(), 'cap:effect=none', 'true identity must preserve explicit effect=none');
  assert(identity.toString() !== 'cap:', 'cap:effect=none must not collapse to the illegal bare top form');
}

// TEST17: Test tag matching: exact match, subset match, wildcard match, value mismatch
function test017_tagMatching() {
  const cap = CapUrn.fromString(test6204_Urn('generate;ext=pdf;target=thumbnail'));

  // Exact match — both directions accept
  const exact = CapUrn.fromString(test6204_Urn('generate;ext=pdf;target=thumbnail'));
  assert(cap.accepts(exact), 'Should accept exact match');
  assert(exact.accepts(cap), 'Exact match should accept in reverse too');

  // Routing direction: request(generate) accepts cap(op,ext,target)
  const subset = CapUrn.fromString(test6204_Urn('generate'));
  assert(subset.accepts(cap), 'General request should accept more specific instance');
  assert(!cap.accepts(subset), 'Specific pattern should reject subset instance');

  // Routing direction: request(ext=*) accepts cap(ext=pdf)
  const wildcard = CapUrn.fromString(test6204_Urn('ext=*'));
  assert(wildcard.accepts(cap), 'Wildcard request should accept specific instance');

  // Conflicting value — neither direction accepts
  const mismatch = CapUrn.fromString(test6204_Urn('extract'));
  assert(!cap.accepts(mismatch), 'Should not accept value mismatch');
  assert(!mismatch.accepts(cap), 'Reverse mismatch should also reject');
}

// TEST18: Test that quoted values with different case do NOT match (case-sensitive)
function test018_matchingCaseSensitiveValues() {
  const cap = CapUrn.fromString('cap:in="media:void";key="HelloWorld";out="media:void"');
  const request = CapUrn.fromString('cap:in="media:void";key=helloworld;out="media:void"');
  assert(!cap.accepts(request), 'Quoted HelloWorld should not match unquoted helloworld');
}

// TEST19: Missing tag in instance causes rejection — pattern's tags are constraints
function test019_missingTagHandling() {
  const cap = CapUrn.fromString(test6204_Urn('generate'));
  const request = CapUrn.fromString(test6204_Urn('ext=pdf'));
  assert(!cap.accepts(request), 'Pattern requiring op should reject instance missing op');
  assert(!request.accepts(cap), 'Pattern requiring ext should reject instance missing ext');

  const cap2 = CapUrn.fromString(test6204_Urn('generate;ext=pdf'));
  const request2 = CapUrn.fromString(test6204_Urn('generate'));
  assert(!cap2.accepts(request2), 'Specific pattern should reject instance missing ext');
  assert(request2.accepts(cap2), 'General request should accept more specific instance');
}

// TEST020: Specificity is the sum of per-tag truth-table scores
// across in/out/y. Marker tags (bare segments and `key=*`) score 2
// (must-have-any), exact `key=value` tags score 4, missing/`?` score
// 0, `x?=v` 1, `x!=v` 3, `!` 5.
//
// test6204_Urn() builds "cap:in=media:void;out=media:record;<tags>" so
// the directional baseline is:
//   in:  media:void   -> {void=*}    -> 2
//   out: media:record -> {record=*}  -> 2
// Total directional baseline: 4.
function test020_specificity() {
  // test6204_Urn() prepends in="media:void" (1 marker, score 2) and
  // out="media:record" (1 marker, score 2). Cap-URN spec is
  // 10000*spec_U(out) + 100*spec_U(in) + spec_U(y).

  const cap1 = CapUrn.fromString(test6204_Urn('type=general'));
  // out=2, in=2, y=4 (type=general exact)
  assertEqual(cap1.specificity(), 10000*2 + 100*2 + 4,
    'out=2, in=2, y=type=general exact=4 -> 20204');

  const cap2 = CapUrn.fromString(test6204_Urn('generate'));
  // out=2, in=2, y=2 (generate marker = must-have-any)
  assertEqual(cap2.specificity(), 10000*2 + 100*2 + 2,
    'out=2, in=2, y=generate marker=2 -> 20202');

  const cap3 = CapUrn.fromString(test6204_Urn('op;ext=pdf'));
  // out=2, in=2, y=2+4 (op marker, ext=pdf exact)
  assertEqual(cap3.specificity(), 10000*2 + 100*2 + 6,
    'out=2, in=2, y=op marker(2)+ext=pdf exact(4) -> 20206');

  // Wildcard in direction normalizes to media: (no tags, score 0).
  const cap4 = CapUrn.fromString(`cap:in=*;out="${MEDIA_OBJECT}";test`);
  // out=2 (record=*), in=0 (media: empty), y=2 (test marker)
  assertEqual(cap4.specificity(), 10000*2 + 100*0 + 2,
    'out=record=2, in=*->0, y=test marker=2 -> 20002');
}

// TEST21: Test builder creates cap URN with correct tags and direction specs
function test021_builder() {
  const cap = new CapUrnBuilder()
    .inSpec('media:void')
    .outSpec('media:object')
    .marker('generate')
    .tag('ext', 'pdf')
    .build();
  assert(cap.hasMarkerTag('generate'), 'Builder should set the generate marker');
  assertEqual(cap.exactValue('ext'), 'pdf', 'Builder should set ext');
  assertEqual(cap.getInSpec(), 'media:void', 'Builder should set inSpec');
  assertEqual(cap.getOutSpec(), 'media:object', 'Builder should set outSpec');
}

// TEST22: Test builder requires both in_spec and out_spec
function test022_builderRequiresDirection() {
  assertThrows(
    () => new CapUrnBuilder().tag('op', 'test').build(),
    ErrorCodes.MISSING_IN_SPEC,
    'Builder should require inSpec'
  );
  assertThrows(
    () => new CapUrnBuilder().inSpec('media:void').tag('op', 'test').build(),
    ErrorCodes.MISSING_OUT_SPEC,
    'Builder should require outSpec'
  );
}

// TEST23: Test builder lowercases keys but preserves value case
function test023_builderPreservesCase() {
  const cap = new CapUrnBuilder()
    .inSpec('media:void')
    .outSpec('media:void')
    .tag('MyKey', 'MyValue')
    .build();
  assertEqual(cap.exactValue('mykey'), 'MyValue', 'Builder should lowercase key but preserve value case');
  assertEqual(cap.exactValue('MyKey'), 'MyValue', 'getTag should be case-insensitive for keys');
}

// TEST24: Directional accepts — pattern's tags are constraints, instance must satisfy
function test024_compatibility() {
  const cap1 = CapUrn.fromString(test6204_Urn('generate;ext=pdf'));
  const cap2 = CapUrn.fromString(test6204_Urn('generate;format=*'));
  const cap3 = CapUrn.fromString(test6204_Urn('type=image;extract'));

  assert(!cap1.accepts(cap2), 'Pattern requiring ext should reject instance missing ext');
  assert(!cap2.accepts(cap1), 'Pattern requiring format should reject instance missing format');
  assert(!cap1.accepts(cap3), 'Different op should not accept');
  assert(!cap3.accepts(cap1), 'Different op should not accept in reverse');

  const general = CapUrn.fromString(test6204_Urn('generate'));
  assert(general.accepts(cap1), 'General request should accept more specific instance');
  assert(!cap1.accepts(general), 'Specific pattern should reject general instance');

  const broadIn = CapUrn.fromString(`cap:in="media:";generate;out="${MEDIA_OBJECT}"`);
  assert(!cap1.accepts(broadIn), 'Specific input should not accept broad wildcard input');
  assert(broadIn.accepts(cap1), 'Wildcard input should accept specific input');
}

// TEST25: find_best_match chooses the serving cap closest to the request: an exact match over a refinement
function test025_bestMatch() {
  const op = CapUrn.fromString(test6204_Urn('op'));
  const pdf = CapUrn.fromString(test6204_Urn('generate;ext=pdf'));
  const generate = CapUrn.fromString(test6204_Urn('generate'));
  const request = CapUrn.fromString(test6204_Urn('generate'));

  // Both generate caps serve the request; the pdf one is more specific.
  assert(pdf.isDispatchable(request), 'The pdf cap serves the request');
  assert(generate.isDispatchable(request), 'The generate cap serves the request');
  assert(pdf.specificity() > generate.specificity(), 'The pdf cap is the more specific');

  // The exact match wins over the more specific refinement, though it is
  // registered after it.
  assert(CapMatcher.findBestMatch([op, pdf, generate], request) === generate,
    'The exact match is chosen over the refinement');

  // A refinement is chosen when nothing matches exactly.
  assert(CapMatcher.findBestMatch([op, pdf], request) === pdf,
    'The refinement is chosen when nothing matches exactly');
}

// TEST26: Test merge combines tags from both caps, subset keeps only specified tags
function test026_mergeAndSubset() {
  const cap1 = CapUrn.fromString(test6204_Urn('generate'));
  const cap2 = CapUrn.fromString('cap:in="media:enc=utf8";ext=pdf;format=binary;out="media:"');

  // Merge (other takes precedence)
  const merged = cap1.merge(cap2);
  assertEqual(merged.getInSpec(), 'media:enc=utf8', 'Merge should take inSpec from other');
  assertEqual(merged.getOutSpec(), 'media:', 'Merge should take outSpec from other');
  assert(merged.hasMarkerTag('generate'), 'Merge should keep original tags');
  assertEqual(merged.exactValue('ext'), 'pdf', 'Merge should add other tags');

  // Subset (always preserves in/out)
  const sub = merged.subset(['ext']);
  assertEqual(sub.exactValue('ext'), 'pdf', 'Subset should keep ext');
  assert(!sub.hasMarkerTag('generate'), 'Subset should drop the generate marker');
  assertEqual(sub.getInSpec(), 'media:enc=utf8', 'Subset should preserve inSpec');
}

// TEST27: Test with_wildcard_tag sets tag to wildcard, including in/out
function test027_wildcardTag() {
  const cap = CapUrn.fromString(test6204_Urn('ext=pdf'));
  const wildcardExt = cap.withWildcardTag('ext');
  assert(wildcardExt.hasMarkerTag('ext'), 'Should set ext to wildcard');

  const wildcardIn = cap.withWildcardTag('in');
  assertEqual(wildcardIn.getInSpec(), 'media:', 'Should set in to canonical top media:');

  const wildcardOut = cap.withWildcardTag('out');
  assertEqual(wildcardOut.getOutSpec(), 'media:', 'Should set out to canonical top media:');
}

// TEST28: Test empty cap URN is illegal after effect transition
function test028_emptyCapUrnNotAllowed() {
  assertThrows(
    () => CapUrn.fromString('cap:'),
    ErrorCodes.ILLEGAL_DECLARATION,
    'Empty cap must be rejected as inadmissible'
  );
}

// TEST29: Test minimal valid cap URN has just in and out, empty tags
function test029_minimalCapUrn() {
  const minimal = CapUrn.fromString('cap:in="media:void";out="media:void"');
  assertEqual(Object.keys(minimal.tags).length, 0, 'Should have no other tags');
  assertEqual(minimal.getInSpec(), 'media:void', 'Should have inSpec');
  assertEqual(minimal.getOutSpec(), 'media:void', 'Should have outSpec');
}

// TEST30: Test extended characters (forward slashes, colons) in tag values
function test030_extendedCharacterSupport() {
  const cap = CapUrn.fromString(test6204_Urn('url=https://example_org/api;path=/some/file'));
  assertEqual(cap.exactValue('url'), 'https://example_org/api', 'Should support colons and slashes');
  assertEqual(cap.exactValue('path'), '/some/file', 'Should support forward slashes');
}

// TEST31: Test wildcard rejected in keys but accepted in values
function test031_wildcardRestrictions() {
  assertThrows(
    () => CapUrn.fromString(test6204_Urn('*=value')),
    ErrorCodes.INVALID_CHARACTER,
    'Should reject wildcard in key'
  );

  // Wildcard accepted in values
  const cap = CapUrn.fromString(test6204_Urn('key=*'));
  assert(cap.hasMarkerTag('key'), 'Should accept wildcard in value');

  // Wildcard in in/out normalizes to media:
  const capWild = CapUrn.fromString('cap:in=*;out=*;key=value');
  assertEqual(capWild.getInSpec(), MEDIA_IDENTITY, 'Wildcard inSpec should normalize to media:');
  assertEqual(capWild.getOutSpec(), MEDIA_IDENTITY, 'Wildcard outSpec should normalize to media:');
}

// TEST7230: a cap-tag may be a set of values, and a value given twice in one
// set is refused as a DuplicateValue.
function test7230_aCapTagSetAndAValueGivenTwice() {
  const cap = CapUrn.fromString(test6204_Urn('format=yaml|json'));
  assert(Constraint.equals(cap.getTag('format'), Constraint.oneOf(['json', 'yaml'], false)),
    `the set of both values, got ${JSON.stringify(cap.getTag('format'))}`);
  assert(cap.toString().includes('format=json|yaml'), cap.toString());
  assertThrows(
    () => CapUrn.fromString(test6204_Urn('format=json|json')),
    ErrorCodes.DUPLICATE_VALUE,
    'a value given twice is refused'
  );
  assertRefuses(() => CapUrn.fromString(test6204_Urn('format=json|json')), /json/, 'the refusal names the value');
}

// TEST7280: RULE13 holds each alias as written: one with an upper-case
// letter, ASCII or not, is refused naming it, never lowered.
function test7280_aliasWithUpperCaseLetterRefused() {
  const body = (alias) => ({ urn: 'cap:effect=none', title: 'Identity', aliases: [alias] });
  for (const alias of ['JSONDoc', 'Kind']) {
    assertRefuses(
      () => Cap.fromJSON(body(alias)),
      new RegExp(`RULE13: Capability 'cap:effect=none' has alias '${alias}', which is not lowercase \\[a-z0-9\\._-\\]\\+`),
      `the alias ${alias} is refused`
    );
  }
  const cap = Cap.fromJSON(body('json-doc'));
  assert(JSON.stringify(cap.aliases) === JSON.stringify(['json-doc']), 'a lowercase alias parses as written');
}

// TEST32: Test duplicate keys are rejected with DuplicateKey error
function test032_duplicateKeyRejection() {
  assertThrows(
    () => CapUrn.fromString(test6204_Urn('key=value1;key=value2')),
    ErrorCodes.DUPLICATE_KEY,
    'Should reject duplicate keys'
  );
}

// TEST33: Test keys that begin with a digit are rejected, digits after the first letter allowed, numeric values allowed
function test033_numericKeyRestriction() {
  for (const text of ['123=value', '123key=value']) {
    assertThrows(
      () => CapUrn.fromString(test6204_Urn(text)),
      ErrorCodes.INVALID_CHARACTER,
      `A key begins with a letter: ${text}`
    );
  }
  // Digits after the first letter are allowed
  const cap1 = CapUrn.fromString(test6204_Urn('key123=value'));
  assertEqual(cap1.exactValue('key123'), 'value', 'Mixed alphanumeric key should be allowed');
  const cap2 = CapUrn.fromString(test6204_Urn('x123key=value'));
  assertEqual(cap2.exactValue('x123key'), 'value', 'Mixed alphanumeric key should be allowed');
}

// TEST34: Test empty values are rejected
function test034_emptyValueError() {
  for (const text of ['cap:in="media:void";key=;out="media:void"', 'cap:key=;other=value']) {
    let threw = false;
    try {
      CapUrn.fromString(text);
    } catch (e) {
      if (e instanceof CapUrnError) {
        threw = true;
      }
    }
    assert(threw, `Empty value should be rejected: ${text}`);
  }
}

// TEST35: Test has_tag is case-sensitive for values, case-insensitive for keys, works for in/out
function test035_hasTagCaseSensitive() {
  const cap = CapUrn.fromString('cap:in="media:void";key="Value";out="media:void"');
  assert(cap.hasTag('key', 'Value'), 'hasTag should match exact value');
  assert(cap.hasTag('KEY', 'Value'), 'hasTag should be case-insensitive for keys');
  assert(!cap.hasTag('key', 'value'), 'hasTag should be case-sensitive for values');
  // The direction is not a cap-tag: it is read with getInSpec/getOutSpec
  assert(!cap.hasTag('in', 'media:void'), 'in is not a cap-tag');
  assert(!cap.hasTag('out', 'media:void'), 'out is not a cap-tag');
  assertEqual(cap.getInSpec(), 'media:void', 'the input is read with getInSpec');
  assertEqual(cap.getOutSpec(), 'media:void', 'the output is read with getOutSpec');
}

// TEST36: Test with_tag preserves value case
function test036_withTagPreservesValue() {
  const cap = CapUrn.fromString('cap:in="media:void";out="media:void"');
  const modified = cap.withTag('key', Constraint.exact('MyValue'));
  assert(Constraint.equals(modified.getTag('key'), Constraint.exact('MyValue')), 'withTag should preserve value case');
}

// TEST37: Test with_tag rejects empty value
function test037_withTagRejectsEmptyValue() {
  const cap = CapUrn.fromString('cap:in="media:void";out="media:void"');
  assertThrows(
    () => cap.withTag('key', Constraint.exact('')),
    ErrorCodes.EMPTY_TAG,
    'withTag should reject an empty exact value'
  );
}

// TEST38: Test semantic equivalence of unquoted and quoted simple lowercase values
function test038_semanticEquivalence() {
  const c1 = CapUrn.fromString('cap:in="media:void";key=simple;out="media:void"');
  const c2 = CapUrn.fromString('cap:in="media:void";key="simple";out="media:void"');
  assert(c1.equals(c2), 'Unquoted simple and quoted "simple" should be equal');
  assert(Constraint.equals(c1.getTag('key'), c2.getTag('key')), 'Values should be identical');
}

// TEST39: Test the direction is read with getInSpec/getOutSpec, and getTag reads cap-tags only
function test039_directionSpecsAreNotCapTags() {
  const cap = CapUrn.fromString('cap:in="media:string";test;out="media:integer"');
  assertEqual(cap.getInSpec(), 'media:string', 'the input is read with getInSpec');
  assertEqual(cap.getOutSpec(), 'media:integer', 'the output is read with getOutSpec');
  assert(cap.hasMarkerTag('test'), 'test is a cap-tag');
  for (const key of ['in', 'out', 'effect', 'IN', 'OUT']) {
    assertEqual(cap.getTag(key), undefined, `${key} is not a cap-tag`);
  }
  assertEqual(Object.keys(cap.tags).length, 1, 'one cap-tag');
}

// TEST40: Matching semantics - exact match succeeds
function test040_matchingSemanticsExactMatch() {
  const cap = CapUrn.fromString(test6204_Urn('generate;ext=pdf'));
  const request = CapUrn.fromString(test6204_Urn('generate;ext=pdf'));
  assert(cap.accepts(request), 'Exact match should accept');
}

// TEST41: Matching semantics - cap missing tag matches (implicit wildcard)
function test041_matchingSemanticsCapMissingTag() {
  const cap = CapUrn.fromString(test6204_Urn('generate'));
  const request = CapUrn.fromString(test6204_Urn('generate;ext=pdf'));
  assert(cap.accepts(request), 'General pattern with only op should accept specific instance');
  assert(!request.accepts(cap), 'Pattern requiring ext should reject instance missing ext');
}

// TEST42: Pattern rejects instance missing required tags
function test042_matchingSemanticsCapHasExtraTag() {
  const cap = CapUrn.fromString(test6204_Urn('generate;ext=pdf;version=2'));
  const request = CapUrn.fromString(test6204_Urn('generate;ext=pdf'));
  assert(!cap.accepts(request), 'Pattern requiring version should reject instance missing version');
  assert(request.accepts(cap), 'General request should accept refined instance');
}

// TEST43: Matching semantics - request wildcard matches specific cap value
// A request that says only "some ext" is not a pdf, so a pattern requiring
// ext=pdf does not accept it: `ext` promises presence, not a value, and
// reading it as "whatever the pattern wants" made `ext` and `ext=pdf`
// equivalent (tagged-urn formal, marker_is_not_exact). The test is kept so this
// path is not taken again.
function test043_matchingSemanticsRequestHasWildcard() {
  const cap = CapUrn.fromString(test6204_Urn('generate;ext=pdf'));
  const request = CapUrn.fromString(test6204_Urn('generate;ext=*'));
  assert(!cap.accepts(request), 'a pdf pattern does not accept "some ext"');
  assert(request.accepts(cap), '"some ext" accepts a pdf');
}

// TEST44: Matching semantics - cap wildcard matches specific request value
function test044_matchingSemanticsCapHasWildcard() {
  const cap = CapUrn.fromString(test6204_Urn('generate;ext=*'));
  const request = CapUrn.fromString(test6204_Urn('generate;ext=pdf'));
  assert(cap.accepts(request), 'Cap wildcard should match specific request value');
}

// TEST45: Matching semantics - value mismatch does not match
function test045_matchingSemanticsValueMismatch() {
  const cap = CapUrn.fromString(test6204_Urn('generate;ext=pdf'));
  const request = CapUrn.fromString(test6204_Urn('generate;ext=docx'));
  assert(!cap.accepts(request), 'Value mismatch should not accept');
}

// TEST46: Matching semantics - fallback pattern (cap missing tag = implicit wildcard)
function test046_matchingSemanticsFallbackPattern() {
  const cap = CapUrn.fromString('cap:in="media:binary";generate-thumbnail;out="media:binary"');
  const request = CapUrn.fromString('cap:ext=wav;in="media:binary";generate-thumbnail;out="media:binary"');
  assert(cap.accepts(request), 'General pattern without ext should accept specific instance');
  assert(!request.accepts(cap), 'Pattern requiring ext should reject instance missing ext');
}

// TEST47: Matching semantics - thumbnail fallback with void input
function test047_matchingSemanticsThumbnailVoidInput() {
  const outBin = 'media:binary';
  const cap = CapUrn.fromString(`cap:in="${MEDIA_VOID}";generate-thumbnail;out="${outBin}"`);
  const request = CapUrn.fromString(`cap:ext=wav;in="${MEDIA_VOID}";generate-thumbnail;out="${outBin}"`);
  assert(cap.accepts(request), 'Thumbnail fallback with void input should match');
}

// TEST48: A pattern that leaves a side open asks nothing of it
// `cap:generate` as a pattern says nothing of what a cap takes or gives: both
// are unknown, not the type "anything", so it fits a cap that takes text and
// gives a record. Read as a type, its open output would be covered only by a
// cap that gives `media:` — which is how a pattern search came to find nothing
// (capdag/formal, Query.ofPattern and fits_asks_what_the_cap_gives). The test is
// kept so this path is not taken again.
function test048_matchingSemanticsWildcardDirection() {
  const cap = CapUrn.fromString('cap:generate');
  const request = CapUrn.fromString(test6204_Urn('generate;ext=pdf'));
  assert(cap.accepts(request), 'a pattern with open sides fits a cap whatever it takes and gives');
  assert(!cap.isEquivalent(request), 'fitting a pattern is not being the same cap');
  assert(!cap.isDispatchable(request), 'media: out guarantees no particular output');
  const anyOutput = CapUrn.fromString('cap:ext=pdf;generate;in="media:enc=utf8"');
  assert(cap.accepts(anyOutput), 'and one that asks for no particular output');
}

// TEST49: Non-overlapping tags — neither direction accepts
function test049_matchingSemanticsCrossDimension() {
  const cap = CapUrn.fromString(test6204_Urn('generate'));
  const request = CapUrn.fromString(test6204_Urn('ext=pdf'));
  assert(!cap.accepts(request), 'Pattern requiring op should reject instance missing op');
  assert(!request.accepts(cap), 'Pattern requiring ext should reject instance missing ext');
}

// TEST50: Matching semantics - direction mismatch prevents matching
function test050_matchingSemanticsDirectionMismatch() {
  const cap = CapUrn.fromString(
    `cap:in="${MEDIA_STRING}";generate;out="${MEDIA_OBJECT}"`
  );
  const request = CapUrn.fromString(
    `cap:in="${MEDIA_IDENTITY}";generate;out="${MEDIA_OBJECT}"`
  );
  assert(!cap.accepts(request), 'Incompatible direction types should not match');
}

// TEST890: Semantic direction matching - generic candidate matches specific request
function test890_directionSemanticMatching() {
  // Generic wildcard cap accepts specific pdf request
  const genericCap = CapUrn.fromString(
    'cap:in="media:";generate-thumbnail;out="media:ext=png;image;thumbnail"'
  );
  const pdfRequest = CapUrn.fromString(
    'cap:in="media:document;ext=pdf";generate-thumbnail;out="media:ext=png;image;thumbnail"'
  );
  assert(genericCap.accepts(pdfRequest), 'Generic wildcard cap must accept pdf request');

  // Also accepts epub
  const epubRequest = CapUrn.fromString(
    'cap:in="media:document;ext=epub";generate-thumbnail;out="media:ext=png;image;thumbnail"'
  );
  assert(genericCap.accepts(epubRequest), 'Generic wildcard cap must accept epub request');

  // Reverse: specific pdf cap does NOT accept generic bytes request
  const pdfCap = CapUrn.fromString(
    'cap:in="media:document;ext=pdf";generate-thumbnail;out="media:ext=png;image;thumbnail"'
  );
  const genericRequest = CapUrn.fromString(
    'cap:in="media:";generate-thumbnail;out="media:ext=png;image;thumbnail"'
  );
  assert(!pdfCap.accepts(genericRequest), 'Specific pdf cap must NOT accept generic wildcard request');

  // PDF cap does NOT accept epub request
  assert(!pdfCap.accepts(epubRequest), 'PDF cap must NOT accept epub request');

  // Output direction: a pattern asking for an image fits a cap that gives
  // png thumbnails, since everything it gives is an image
  const specificOutCap = CapUrn.fromString(
    'cap:in="media:";generate-thumbnail;out="media:ext=png;image;thumbnail"'
  );
  const genericOutRequest = CapUrn.fromString(
    'cap:in="media:";generate-thumbnail;out="media:image"'
  );
  assert(genericOutRequest.accepts(specificOutCap),
    'a pattern asking for an image fits a cap producing image;png;thumbnail');

  // Reverse output: a pattern asking for png thumbnails does not fit a cap
  // whose declared output is an image of no file type
  const genericOutCap = CapUrn.fromString(
    'cap:in="media:";generate-thumbnail;out="media:image"'
  );
  const specificOutRequest = CapUrn.fromString(
    'cap:in="media:";generate-thumbnail;out="media:ext=png;image;thumbnail"'
  );
  assert(!specificOutRequest.accepts(genericOutCap),
    'a pattern requiring image;png;thumbnail does not fit a cap producing an image of no file type');
}

// TEST891: Semantic direction specificity — more constraints in either axis means a higher score under the truth-table-driven sum. media: (top, no tags) scores 0; each marker tag scores 2; each exact tag scores 4.
function test891_directionSemanticSpecificity() {
  const genericCap = CapUrn.fromString(
    'cap:in="media:";generate-thumbnail;out="media:ext=png;image;thumbnail"'
  );
  const specificCap = CapUrn.fromString(
    'cap:in="media:document;ext=pdf";generate-thumbnail;out="media:ext=png;image;thumbnail"'
  );

  // generic:
  //   out=media:ext=png;image;thumbnail -> 4 (ext=png exact-value) + 2 + 2 = 8
  //   in=media:                     -> 0
  //   y: generate-thumbnail marker  -> 2
  //   spec_C = 10000*8 + 100*0 + 2 = 80002
  assertEqual(genericCap.specificity(), 10000*8 + 100*0 + 2,
    'out=ext=png(4)+image(2)+thumbnail(2)=8 + in=media:(0) + generate-thumbnail marker(2) = 80002');
  // specific:
  //   out=media:ext=png;image;thumbnail -> 8
  //   in=media:document;ext=pdf              -> 6 (ext=pdf is an exact-value tag: 4; document is a marker: 2)
  //   y: generate-thumbnail marker  -> 2
  //   spec_C = 10000*8 + 100*6 + 2 = 80602
  assertEqual(specificCap.specificity(), 10000*8 + 100*6 + 2,
    'out=ext=png(4)+image(2)+thumbnail(2)=8 + in=ext=pdf(4)+document(2)=6 + generate-thumbnail marker(2) = 80602');
  assert(specificCap.specificity() > genericCap.specificity(), 'pdf should be more specific');

  // CapMatcher should prefer more specific
  const pdfRequest = CapUrn.fromString(
    'cap:in="media:document;ext=pdf";generate-thumbnail;out="media:ext=png;image;thumbnail"'
  );
  const best = CapMatcher.findBestMatch([genericCap, specificCap], pdfRequest);
  assert(best !== null, 'Should find a match');
  assertEqual(best.getInSpec(), 'media:document;ext=pdf', 'Should prefer more specific pdf cap');
}

// ============================================================================
// validation.rs: TEST053-TEST056
// ============================================================================

// TEST6208: N/A for JS (Rust-only validation infrastructure)

// TEST60: Test wrong prefix fails with InvalidPrefix error showing expected and actual prefix
function test060_wrongPrefixFails() {
  assertThrowsMediaUrn(
    () => MediaUrn.fromString('cap:string'),
    MediaUrnErrorCodes.INVALID_PREFIX,
    'Wrong prefix should fail with INVALID_PREFIX'
  );
}

// TEST061: REMOVED — the binary/text distinction no longer exists in the
// vocabulary (isBinary() was deleted from MediaUrn; everything is bytes).
// Encoding is now expressed by the orthogonal `enc=` tag, exercised by TEST067.

// TEST62: Test is_record returns true when record marker tag is present indicating key-value structure
function test062_isRecord() {
  assert(MediaUrn.fromString(MEDIA_OBJECT).isRecord(), 'MEDIA_OBJECT should be record');
  assert(MediaUrn.fromString('media:custom;record').isRecord(), 'custom;record should be record');
  assert(MediaUrn.fromString(MEDIA_JSON).isRecord(), 'MEDIA_JSON should be record');
  // Without record marker, is_record is false
  assert(!MediaUrn.fromString('media:enc=utf8').isRecord(), 'plain text should not be record');
  assert(!MediaUrn.fromString(MEDIA_STRING).isRecord(), 'MEDIA_STRING should not be record');
  assert(!MediaUrn.fromString(MEDIA_STRING_LIST).isRecord(), 'MEDIA_STRING_LIST should not be record');
}

// TEST63: Test is_scalar returns true when list marker tag is absent (scalar is default)
function test063_isScalar() {
  assert(MediaUrn.fromString(MEDIA_STRING).isScalar(), 'MEDIA_STRING should be scalar');
  assert(MediaUrn.fromString(MEDIA_INTEGER).isScalar(), 'MEDIA_INTEGER should be scalar');
  assert(MediaUrn.fromString(MEDIA_NUMBER).isScalar(), 'MEDIA_NUMBER should be scalar');
  assert(MediaUrn.fromString(MEDIA_BOOLEAN).isScalar(), 'MEDIA_BOOLEAN should be scalar');
  assert(MediaUrn.fromString(MEDIA_OBJECT).isScalar(), 'MEDIA_OBJECT (record but scalar) should be scalar');
  assert(MediaUrn.fromString('media:enc=utf8').isScalar(), 'plain text should be scalar');
  // With list marker, is_scalar is false
  assert(!MediaUrn.fromString(MEDIA_STRING_LIST).isScalar(), 'MEDIA_STRING_LIST should not be scalar');
  assert(!MediaUrn.fromString(MEDIA_OBJECT_LIST).isScalar(), 'MEDIA_OBJECT_LIST should not be scalar');
}

// TEST64: Test is_list returns true when list marker tag is present indicating ordered collection
function test064_isList() {
  assert(MediaUrn.fromString(MEDIA_STRING_LIST).isList(), 'MEDIA_STRING_LIST should be list');
  assert(MediaUrn.fromString(MEDIA_INTEGER_LIST).isList(), 'MEDIA_INTEGER_LIST should be list');
  assert(MediaUrn.fromString(MEDIA_OBJECT_LIST).isList(), 'MEDIA_OBJECT_LIST should be list');
  assert(!MediaUrn.fromString(MEDIA_STRING).isList(), 'MEDIA_STRING should not be list');
  assert(!MediaUrn.fromString(MEDIA_OBJECT).isList(), 'MEDIA_OBJECT should not be list');
}

// TEST65: Test is_opaque returns true when record marker is absent (opaque is default)
function test065_isOpaque() {
  assert(MediaUrn.fromString(MEDIA_STRING).isOpaque(), 'MEDIA_STRING should be opaque');
  assert(MediaUrn.fromString(MEDIA_STRING_LIST).isOpaque(), 'MEDIA_STRING_LIST (list but no record) should be opaque');
  assert(MediaUrn.fromString(MEDIA_PDF).isOpaque(), 'MEDIA_PDF should be opaque');
  assert(MediaUrn.fromString('media:enc=utf8').isOpaque(), 'plain text should be opaque');
  // With record marker, is_opaque is false
  assert(!MediaUrn.fromString(MEDIA_OBJECT).isOpaque(), 'MEDIA_OBJECT should not be opaque');
  assert(!MediaUrn.fromString(MEDIA_JSON).isOpaque(), 'MEDIA_JSON should not be opaque');
}

// TEST66: Test is_json returns true only when json marker tag is present for JSON representation
function test066_isJson() {
  assert(MediaUrn.fromString(MEDIA_JSON).isJson(), 'MEDIA_JSON should be json');
  assert(MediaUrn.fromString('media:custom;enc=utf8;fmt=json').isJson(), 'fmt=json should be json');
  // record alone does not mean JSON representation
  assert(!MediaUrn.fromString(MEDIA_OBJECT).isJson(), 'MEDIA_OBJECT should not be json');
  assert(!MediaUrn.fromString('media:enc=utf8').isJson(), 'plain text should not be json');
}

// TEST67: A media is characters iff it declares an encoding (`enc=`). Every textual value carries it — free text and the textual serializations alike (a JSON record is UTF-8) — while a boolean, a number, an image and the top type do not. What a text is for is `text`'s to say (TEST1973), never enc's.
function test067_isText() {
  // Has enc= → characters
  assert(MediaUrn.fromString(MEDIA_STRING).getTag('enc') !== undefined, 'MEDIA_STRING should have enc');
  assertEqual(MediaUrn.fromString(MEDIA_JSON).exactValue('enc'), 'utf8', 'a JSON record is UTF-8');
  // No enc= → not characters
  assert(MediaUrn.fromString(MEDIA_BOOLEAN).getTag('enc') === undefined, 'MEDIA_BOOLEAN is its own kind, not text');
  assert(MediaUrn.fromString(MEDIA_INTEGER).getTag('enc') === undefined, 'MEDIA_INTEGER should not have enc');
  assert(MediaUrn.fromString(MEDIA_IDENTITY).getTag('enc') === undefined, 'MEDIA_IDENTITY should not have enc');
  assert(MediaUrn.fromString(MEDIA_PNG).getTag('enc') === undefined, 'MEDIA_PNG should not have enc');
  assert(MediaUrn.fromString(MEDIA_OBJECT).getTag('enc') === undefined, 'MEDIA_OBJECT should not have enc');
}

// TEST1973: Prose is UTF-8 text written to be read. Every prose file type, a document page and the kinds of prose conform to MEDIA_PLAIN_TEXT; a bare UTF-8 string, markup, serialized data and pip requirements do not. Every textual value — prose and the textual serializations alike — is a UTF-8 string and conforms to MEDIA_STRING.
function test1973_plainTextAndUtf8Strings() {
  const plain = MediaUrn.fromString(MEDIA_PLAIN_TEXT);
  const string = MediaUrn.fromString(MEDIA_STRING);
  for (const urn of [
    MEDIA_TXT, MEDIA_MD, MEDIA_RST, MEDIA_LOG, MEDIA_TEXTABLE_PAGE,
    'media:enc=utf8;text=prose;text-kind=digitized',
    'media:enc=utf8;text=prose;text-kind=image-description',
  ]) {
    assert(MediaUrn.fromString(urn).conformsTo(plain), `${urn} is prose`);
  }
  for (const urn of [
    MEDIA_STRING, MEDIA_HTML, MEDIA_JSON, MEDIA_YAML, MEDIA_CSV, 'media:code;enc=utf8;python',
    'media:enc=utf8;ext=txt;text=pip-requirements',
  ]) {
    assert(!MediaUrn.fromString(urn).conformsTo(plain), `${urn} is not prose`);
  }
  for (const urn of [MEDIA_PLAIN_TEXT, MEDIA_TXT, MEDIA_HTML, MEDIA_JSON, MEDIA_JSON_LIST, MEDIA_YAML, MEDIA_CSV]) {
    assert(MediaUrn.fromString(urn).conformsTo(string), `${urn} is a UTF-8 string`);
  }
  for (const urn of [MEDIA_BOOLEAN, MEDIA_INTEGER, MEDIA_PNG, MEDIA_OBJECT]) {
    assert(!MediaUrn.fromString(urn).conformsTo(string), `${urn} is not characters`);
  }
}

// TEST68: is_void is true only for the void marker: media:void; not media:!void (must not be void), media:?void (unconstrained), a URN with no void tag, or media:
function test068_isVoid() {
  assert(MediaUrn.fromString('media:void').isVoid(), 'media:void should be void');
  assert(!MediaUrn.fromString('media:!void').isVoid(), 'media:!void should not be void');
  assert(!MediaUrn.fromString('media:?void').isVoid(), 'media:?void should not be void');
  assert(!MediaUrn.fromString(MEDIA_STRING).isVoid(), 'MEDIA_STRING should not be void');
  assert(!MediaUrn.fromString('media:').isVoid(), 'media: should not be void');
}

// TEST069-TEST6240: N/A for JS (Rust-only binary_media_urn_for_ext/text_media_urn_for_ext)

// TEST71: Test to_string roundtrip ensures serialization and deserialization preserve URN structure
function test071_toStringRoundtrip() {
  const constants = [MEDIA_STRING, MEDIA_INTEGER, MEDIA_OBJECT, MEDIA_IDENTITY, MEDIA_PDF, MEDIA_JSON];
  for (const constant of constants) {
    const parsed = MediaUrn.fromString(constant);
    const reparsed = MediaUrn.fromString(parsed.toString());
    assert(parsed.equals(reparsed), `Round-trip failed for ${constant}`);
  }
}

// TEST72: Test all media URN constants parse successfully as valid media URNs
function test072_constantsParse() {
  const constants = [
    MEDIA_STRING, MEDIA_INTEGER, MEDIA_NUMBER, MEDIA_BOOLEAN,
    MEDIA_OBJECT, MEDIA_STRING_LIST, MEDIA_INTEGER_LIST,
    MEDIA_NUMBER_LIST, MEDIA_BOOLEAN_LIST, MEDIA_OBJECT_LIST,
    MEDIA_IDENTITY, MEDIA_VOID, MEDIA_PNG, MEDIA_PDF, MEDIA_EPUB,
    MEDIA_MD, MEDIA_TXT, MEDIA_RST, MEDIA_LOG, MEDIA_HTML, MEDIA_XML,
    MEDIA_JSON, MEDIA_YAML, MEDIA_JSON_SCHEMA, MEDIA_AUDIO, MEDIA_VIDEO,
    MEDIA_MODEL_SPEC, MEDIA_AVAILABILITY_OUTPUT, MEDIA_PATH_OUTPUT,
    MEDIA_PLAIN_TEXT
  ];
  for (const constant of constants) {
    const parsed = MediaUrn.fromString(constant);
    assert(parsed !== null, `Constant ${constant} should parse as valid MediaUrn`);
  }
}

// TEST6242: N/A for JS (Rust has binary_media_urn_for_ext/text_media_urn_for_ext)

// TEST74: Test media URN conforms_to using tagged URN semantics with specific and generic requirements
function test074_mediaUrnMatching() {
  const pdfUrn = MediaUrn.fromString(MEDIA_PDF);
  const pdfPattern = MediaUrn.fromString('media:document;ext=pdf');
  assert(pdfUrn.conformsTo(pdfPattern), 'MEDIA_PDF should conform to media:document;ext=pdf');

  const mdUrn = MediaUrn.fromString(MEDIA_MD);
  const mdPattern = MediaUrn.fromString('media:ext=md;text=prose');
  assert(mdUrn.conformsTo(mdPattern), 'MEDIA_MD should conform to media:ext=md;text=prose');

  // Same URN conforms to itself
  assert(pdfUrn.conformsTo(pdfUrn), 'Same URN should conform to itself');
}

// TEST75: Test accepts with implicit wildcards where handlers with fewer tags can handle more requests
function test075_accepts() {
  const handler = MediaUrn.fromString(MEDIA_PDF);
  const sameReq = MediaUrn.fromString(MEDIA_PDF);
  assert(handler.accepts(sameReq), 'Handler should accept same request');

  const generalHandler = MediaUrn.fromString(MEDIA_IDENTITY);
  const specificReq = MediaUrn.fromString(MEDIA_PDF);
  assert(generalHandler.accepts(specificReq), 'General handler should accept specific request');
}

// TEST76: Test specificity increases with more tags for ranking conformance
function test076_specificity() {
  const s1 = MediaUrn.fromString('media:');
  const s2 = MediaUrn.fromString('media:document;ext=pdf');
  const s3 = MediaUrn.fromString('media:ext=png;image;thumbnail');
  assert(s2.specificity() > s1.specificity(), 'pdf should be more specific than wildcard');
  assert(s3.specificity() > s2.specificity(), 'image;png;thumbnail should be more specific than pdf');
}

// TEST77: Test serde roundtrip serializes to JSON string and deserializes back correctly
function test077_serdeRoundtrip() {
  const original = MediaUrn.fromString(MEDIA_PDF);
  const json = JSON.stringify({ urn: original.toString() });
  const parsed = JSON.parse(json);
  const restored = MediaUrn.fromString(parsed.urn);
  assert(original.equals(restored), 'JSON round-trip should preserve MediaUrn');
}

// TEST78: conforms_to behavior between MEDIA_OBJECT and MEDIA_STRING
function test078_debugMatchingBehavior() {
  const objUrn = MediaUrn.fromString(MEDIA_OBJECT);
  const strUrn = MediaUrn.fromString(MEDIA_STRING);
  assert(!objUrn.conformsTo(strUrn), 'MEDIA_OBJECT should NOT conform to MEDIA_STRING');
}

// ============================================================================
// media_def.rs: TEST088-TEST110
// ============================================================================

// TEST6277: N/A for JS (async registry, Rust-only)
// TEST6279: N/A for JS
// TEST6280: N/A for JS

/** The one definition a URN of one kind resolves to. */
function onlyDefinition(definitions) {
  assertEqual(definitions.length, 1, 'a URN of one kind resolves to one definition');
  return definitions[0];
}

// TEST6282: Test resolving a custom media URN from a registry-seeded media def
function test6282_resolveCustomMediaDef() {
  const mediaDefs = [
    { urn: 'media:custom-json', media_type: 'application/json', title: 'Custom JSON', profile_uri: 'https://example.com/schema/custom' }
  ];
  const spec = onlyDefinition(resolveMediaUrn('media:custom-json', mediaDefs));
  assertEqual(spec.contentType, 'application/json', 'Should resolve custom spec');
  assertEqual(spec.profile, 'https://example.com/schema/custom', 'Should have custom profile');
}

// TEST6283: Test resolving a custom record media def carrying a schema from a registry-seeded media def
function test6283_resolveCustomWithSchema() {
  const mediaDefs = [
    {
      urn: 'media:rich-xml',
      media_type: 'application/xml',
      title: 'Rich XML',
      profile_uri: 'https://example.com/schema/rich',
      schema: { type: 'object' }
    }
  ];
  const spec = onlyDefinition(resolveMediaUrn('media:rich-xml', mediaDefs));
  assertEqual(spec.contentType, 'application/xml', 'Should resolve rich spec');
  assert(spec.schema !== null, 'Should have schema');
  assertEqual(spec.schema.type, 'object', 'Schema should have correct type');
}

// TEST93: Test resolving unknown media URN fails with UnresolvableMediaUrn error
function test93_resolveUnresolvableFailsHard() {
  let caught = null;
  try {
    resolveMediaUrn('media:nonexistent', []);
  } catch (e) {
    caught = e;
  }
  assert(caught instanceof MediaDefError && caught.code === MediaDefErrorCodes.UNRESOLVABLE_MEDIA_URN,
    `Should fail hard on unresolvable media URN, got ${caught}`);
  assertEqual(caught.mediaUrn, 'media:nonexistent', 'the error names the URN');
  assertEqual(caught.shape, 'media:nonexistent', 'and the shape that has no definition');
}

const SIZE = 'media:enc=utf8;size=large|small';
const SMALL = 'media:enc=utf8;size=small';
const LARGE = 'media:enc=utf8;size=large';

/** The definitions of the two shapes of SIZE: a small size of at most 3
 * bytes and a large one of at least 10, each stating its rule as a schema
 * and as a validation rule. */
const sizeDefinitions = () => [
  { urn: SMALL, media_type: 'text/plain', title: SMALL, schema: { type: 'string', maxLength: 3 }, validation: { max_length: 3 } },
  { urn: LARGE, media_type: 'text/plain', title: LARGE, schema: { type: 'string', minLength: 10 }, validation: { min_length: 10 } },
];

/** The ValidationError `fn` throws. */
function validationRefusal(fn, what) {
  let caught = null;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  assert(caught instanceof ValidationError, `${what}: expected a ValidationError, got ${caught && caught.stack}`);
  return caught;
}

/** A cap `measure` whose one arg, at position 0, is of `mediaUrn`. */
function measureCap(mediaUrn, name = 'size') {
  const cap = new Cap(CapUrn.fromString('cap:in="media:void";measure;out="media:enc=utf8;note"'), 'Measure', ['measure']);
  cap.addArg(new CapArg(mediaUrn, name, true, [new ArgSource({ position: 0 })]));
  return cap;
}

// TEST7352: an argument whose type names a set of values is held to the
// definition of each shape: a value one of them takes passes, and one none
// takes is refused naming each definition.
function test7352_anArgumentOfASetOfValuesIsHeldToAShapesDefinition() {
  const cap = measureCap(SIZE);
  for (const taken of ['ab', 'abcdefghijk']) {
    InputValidator.validatePositionalArguments(cap, [taken], sizeDefinitions());
    InputValidator.validateNamedArguments(cap, [{ name: 'size', value: taken }], sizeDefinitions());
  }
  const refusal = validationRefusal(
    () => InputValidator.validatePositionalArguments(cap, ['abcdef'], sizeDefinitions()), 'a value of neither shape is refused');
  assert(refusal.message.includes(SMALL) && refusal.message.includes(LARGE), `each definition is named: ${refusal.message}`);
  assertEqual(refusal.type, 'InvalidArgumentType', 'the value is no value of the argument\'s type');
  assertEqual(refusal.details.refusals.map(each => each.mediaUrn).join(' '), `${LARGE} ${SMALL}`, 'one refusal per shape, in the shapes\' order');
}

// TEST7353: an output whose type names a set of values is held to the
// definition of each shape, as an argument is.
function test7353_anOutputOfASetOfValuesIsHeldToAShapesDefinition() {
  const cap = new Cap(CapUrn.fromString(`cap:in="media:void";measure;out="${SIZE}"`), 'Measure', ['measure']);
  cap.addOutput(new CapOutput(SIZE, 'size', 'The size'));
  for (const taken of ['ab', 'abcdefghijk']) {
    OutputValidator.validateOutput(cap, taken, sizeDefinitions());
  }
  const refusal = validationRefusal(
    () => OutputValidator.validateOutput(cap, 'abcdef', sizeDefinitions()), 'a value of neither shape is refused');
  assert(refusal.message.includes(SMALL) && refusal.message.includes(LARGE), `each definition is named: ${refusal.message}`);
  assertEqual(refusal.type, 'InvalidOutputType', 'the output is no value of its type');
}

// TEST8496: a value is held to the JSON schema its media definition declares:
// a value breaking the schema is refused, naming the definition and what the
// schema says, and one meeting it passes. The output is held the same way.
function test8496_aValueIsHeldToItsDefinitionsSchema() {
  const WINDOW = 'media:integer;window';
  const definitions = [{ urn: WINDOW, media_type: 'application/json', title: 'Window', schema: { type: 'integer', minimum: 1 } }];
  const cap = measureCap(WINDOW, 'window');
  InputValidator.validatePositionalArguments(cap, [20], definitions);
  for (const [broken, what] of [['20', 'a string for an integer'], [2.5, 'a float for an integer'], [0, 'below the minimum']]) {
    const refusal = validationRefusal(() => InputValidator.validatePositionalArguments(cap, [broken], definitions), what);
    assertEqual(refusal.type, 'InvalidArgumentType', what);
    const [only] = refusal.details.refusals;
    assertEqual(only.kind, 'schema', `${what}: the schema refuses it`);
    assertEqual(only.mediaUrn, WINDOW, `${what}: naming the definition`);
    assert(only.schemaErrors.length > 0, `${what}: with what the schema says`);
  }
  const produces = new Cap(CapUrn.fromString(`cap:in="media:void";measure;out="${WINDOW}"`), 'Measure', ['measure']);
  produces.addOutput(new CapOutput(WINDOW, 'window', 'The window'));
  OutputValidator.validateOutput(produces, 20, definitions);
  assertEqual(validationRefusal(() => OutputValidator.validateOutput(produces, '20', definitions), 'a string output').type,
    'InvalidOutputType', 'an output breaking the schema is refused');
}

/**
 * A Draft-07 schema of a list of whole numbers that holds each keyword a
 * subset reader could leave out: its items differ (`uniqueItems`), and a list
 * of more than two holds no item below 10 (`if`/`then`/`else`).
 */
const DISTINCT_SIZES_SCHEMA = () => ({
  $schema: 'http://json-schema.org/draft-07/schema#',
  type: 'array',
  items: { type: 'integer' },
  uniqueItems: true,
  if: { maxItems: 2 },
  then: { items: { minimum: 0 } },
  else: { items: { minimum: 10 } },
});

// TEST8493: a value given an argument is held to its definition's schema as
// Draft-07 reads it, every keyword included: a list meeting uniqueItems and
// if/then/else passes, one with a repeated item is refused by uniqueItems and
// a long one with a small item by the else branch, each error naming where in
// the value it is. A schema that is no Draft-07 schema does not compile, and
// is the refusal of every value.
function test8493_anArgumentIsHeldToEveryDraft07Keyword() {
  const SIZES = 'media:list;sizes';
  const definitions = [{ urn: SIZES, media_type: 'application/json', title: 'Sizes', schema: DISTINCT_SIZES_SCHEMA() }];
  const cap = measureCap(SIZES, 'sizes');
  for (const taken of [[1, 2], [10, 11, 12], []]) {
    InputValidator.validatePositionalArguments(cap, [taken], definitions);
  }
  const schemaErrorsOf = (value, what) => {
    const refusal = validationRefusal(() => InputValidator.validatePositionalArguments(cap, [value], definitions), what);
    assertEqual(refusal.type, 'InvalidArgumentType', what);
    const [only] = refusal.details.refusals;
    assertEqual(only.kind, 'schema', `${what}: the schema refuses it`);
    return only.schemaErrors;
  };
  const repeated = schemaErrorsOf([1, 1], 'a repeated item');
  assert(repeated.includes(': Duplicate items at indexes 0 and 1.'), `uniqueItems, at the list: ${repeated.join(' | ')}`);
  const small = schemaErrorsOf([1, 2, 30], 'a small item in a long list');
  assert(small.includes('/0: 1 is less than 10.') && small.includes('/1: 2 is less than 10.'),
    `the else branch, at each item: ${small.join(' | ')}`);
  assert(!small.some(error => error.startsWith('/2')), `an item meeting it is not named: ${small.join(' | ')}`);

  const malformed = [{ urn: SIZES, media_type: 'application/json', title: 'Sizes', schema: { type: 'list' } }];
  const refusal = validationRefusal(() => InputValidator.validatePositionalArguments(cap, [[1]], malformed), 'a schema that does not compile');
  const [only] = refusal.details.refusals;
  assertEqual(only.schemaErrors.length, 1, 'one refusal: the schema');
  assert(only.schemaErrors[0].startsWith('Failed to compile schema: '), only.schemaErrors[0]);
  assert(only.schemaErrors[0].includes('/type: Instance does not match any of ["array","boolean","integer","null","number","object","string"].'),
    `naming the keyword the meta-schema refuses: ${only.schemaErrors[0]}`);
}

// TEST7356: a media definition's profile URL is no rule: a definition naming
// a profile and declaring neither a schema nor validation keys takes every
// value, a string under a URL ending /schema/integer among them, as an
// argument's value and as an output. capdag-js fetches nothing from it.
function test7356_aProfileUrlIsNoRuleAndNothingIsFetched() {
  const COUNT = 'media:count;numeric';
  const definitions = [{ urn: COUNT, media_type: 'application/json', title: 'Count', profile_uri: 'https://capdag.com/schema/integer' }];
  const cap = measureCap(COUNT, 'count');
  const counting = new Cap(CapUrn.fromString(`cap:in="media:void";count;out="${COUNT}"`), 'Count', ['count']);
  counting.addOutput(new CapOutput(COUNT, 'count', 'The count'));
  for (const value of ['twelve', 2.5, { n: 1 }, 12]) {
    InputValidator.validatePositionalArguments(cap, [value], definitions);
    OutputValidator.validateOutput(counting, value, definitions);
  }
}

// TEST8498: an argument that names no media URN is the cap's error, naming
// the argument: no value of it can be validated, so none passes unchecked.
function test8498_anArgumentWithNoMediaUrnIsRefused() {
  const cap = measureCap(null, 'size');
  const refusal = validationRefusal(() => InputValidator.validatePositionalArguments(cap, ['ab'], sizeDefinitions()),
    'an argument with no media URN');
  assertEqual(refusal.type, 'InvalidCapSchema', 'the cap is at fault');
  assert(refusal.message.includes("argument 'size' names no media URN"), refusal.message);
}

// TEST6286: N/A for JS (no registry concept)
// TEST6288: N/A for JS (Rust serde)
// TEST6290: N/A for JS (Rust serde)
// TEST6292: N/A for JS (Rust validation function)
// TEST6294: N/A for JS

// TEST99: Test ResolvedMediaDef is_binary returns true when enc tag is absent
function test99_resolvedIsBinary() {
  const spec = new MediaDef('application/octet-stream', null, null, 'Binary', null, MEDIA_IDENTITY);
  assert(spec.isBinary(), 'Resolved binary spec should be binary');
}

// TEST100: Test ResolvedMediaDef is_record returns true when record marker is present
function test100_resolvedIsRecord() {
  const spec = new MediaDef('application/json', null, null, 'Object', null, MEDIA_OBJECT);
  assert(spec.isRecord(), 'Resolved object spec should be record');
}

// TEST101: Test ResolvedMediaDef is_scalar returns true when list marker is absent
function test101_resolvedIsScalar() {
  const spec = new MediaDef('text/plain', null, null, 'String', null, MEDIA_STRING);
  assert(spec.isScalar(), 'Resolved string spec should be scalar');
}

// TEST102: Test ResolvedMediaDef is_list returns true when list marker is present
function test102_resolvedIsList() {
  const spec = new MediaDef('text/plain', null, null, 'String List', null, MEDIA_STRING_LIST);
  assert(spec.isList(), 'Resolved string_list spec should be list');
}

// TEST103: Test ResolvedMediaDef is_json returns true when json tag is present
function test103_resolvedIsJson() {
  const spec = new MediaDef('application/json', null, null, 'JSON', null, MEDIA_JSON);
  assert(spec.isJSON(), 'Resolved json spec should be JSON');
}

// TEST104: Test ResolvedMediaDef is_text returns true when enc tag is present
function test104_resolvedIsText() {
  const spec = new MediaDef('text/plain', null, null, 'String', null, MEDIA_STRING);
  assert(spec.isText(), 'Resolved string spec should be text');
}

// TEST105: Test metadata propagates from media def def to resolved media def
function test105_metadataPropagation() {
  const mediaDefs = [
    {
      urn: 'media:custom-setting',
      media_type: 'text/plain',
      title: 'Custom Setting',
      profile_uri: 'https://example.com/schema',
      metadata: {
        category_key: 'interface',
        ui_type: 'SETTING_UI_TYPE_CHECKBOX',
        subcategory_key: 'appearance',
        display_index: 5
      }
    }
  ];
  const resolved = onlyDefinition(resolveMediaUrn('media:custom-setting', mediaDefs));
  assert(resolved.metadata !== null, 'Should have metadata');
  assertEqual(resolved.metadata.category_key, 'interface', 'Should propagate category_key');
  assertEqual(resolved.metadata.ui_type, 'SETTING_UI_TYPE_CHECKBOX', 'Should propagate ui_type');
  assertEqual(resolved.metadata.display_index, 5, 'Should propagate display_index');
}

// TEST106: Test metadata and validation can coexist in media definition
function test106_metadataWithValidation() {
  const mediaDefs = [
    {
      urn: 'media:bounded-number;numeric',
      media_type: 'text/plain',
      title: 'Bounded Number',
      validation: { min: 0, max: 100 },
      metadata: { category_key: 'inference', ui_type: 'SETTING_UI_TYPE_SLIDER' }
    }
  ];
  const resolved = onlyDefinition(resolveMediaUrn('media:bounded-number;numeric', mediaDefs));
  assert(resolved.validation !== null, 'Should have validation');
  assertEqual(resolved.validation.min, 0, 'Should have min');
  assertEqual(resolved.validation.max, 100, 'Should have max');
  assert(resolved.metadata !== null, 'Should have metadata');
  assertEqual(resolved.metadata.category_key, 'inference', 'Should have category_key');
}

// TEST107: Test extensions field propagates from media def def to resolved
function test107_extensionsPropagation() {
  const mediaDefs = [
    {
      urn: 'media:document;ext=pdf',
      media_type: 'application/pdf',
      title: 'PDF Document',
      extensions: ['pdf']
    }
  ];
  const resolved = onlyDefinition(resolveMediaUrn('media:document;ext=pdf', mediaDefs));
  assert(Array.isArray(resolved.extensions), 'Extensions should be an array');
  assertEqual(resolved.extensions.length, 1, 'Should have one extension');
  assertEqual(resolved.extensions[0], 'pdf', 'Should have pdf extension');
}

// TEST108: Test creating new cap with URN, title, and command verifies correct initialization
function test108_extensionsSerialization() {
  // Test that MediaDef can hold extensions correctly
  const spec = new MediaDef('application/pdf', null, null, 'PDF', null, 'media:document;ext=pdf', null, null, ['pdf']);
  assert(Array.isArray(spec.extensions), 'Extensions should be array');
  assertEqual(spec.extensions[0], 'pdf', 'Should have pdf extension');
}

// TEST109: Test creating cap with metadata initializes and retrieves metadata correctly
function test109_extensionsWithMetadataAndValidation() {
  const mediaDefs = [
    {
      urn: 'media:custom-output',
      media_type: 'application/json',
      title: 'Custom Output',
      validation: { min_length: 1, max_length: 1000 },
      metadata: { category: 'output' },
      extensions: ['json']
    }
  ];
  const resolved = onlyDefinition(resolveMediaUrn('media:custom-output', mediaDefs));
  assert(resolved.validation !== null, 'Should have validation');
  assert(resolved.metadata !== null, 'Should have metadata');
  assert(Array.isArray(resolved.extensions), 'Should have extensions');
  assertEqual(resolved.extensions[0], 'json', 'Should have json extension');
}

// TEST110: Test cap matching with subset semantics for request fulfillment
function test110_multipleExtensions() {
  const mediaDefs = [
    {
      urn: 'media:ext=jpeg;image',
      media_type: 'image/jpeg',
      title: 'JPEG Image',
      extensions: ['jpg', 'jpeg']
    }
  ];
  const resolved = onlyDefinition(resolveMediaUrn('media:ext=jpeg;image', mediaDefs));
  assertEqual(resolved.extensions.length, 2, 'Should have two extensions');
  assertEqual(resolved.extensions[0], 'jpg', 'First extension should be jpg');
  assertEqual(resolved.extensions[1], 'jpeg', 'Second extension should be jpeg');
}

// TEST115: Test CapArg serialization and deserialization with multiple sources
function test115_capArgSerialization() {
  const arg = new CapArg(
    MEDIA_STRING, 'string',
    true,
    [new ArgSource({ cli_flag: '--name' }), new ArgSource({ position: 0 })],
    {
      arg_description: 'The name argument',
      default_value: 400,
      metadata: { kind: 'example', flags: [true, false] }
    }
  );

  const json = arg.toJSON();
  assertEqual(json.media_urn, MEDIA_STRING, 'media_urn must serialize');
  assertEqual(json.required, true, 'required must serialize');
  assertEqual(json.arg_description, 'The name argument', 'arg_description must serialize');
  assertEqual(json.default_value, 400, 'numeric default_value must serialize as number');
  assertEqual(JSON.stringify(json.metadata), JSON.stringify({ kind: 'example', flags: [true, false] }),
    'metadata must serialize as arbitrary JSON');

  const roundTripped = CapArg.fromJSON(JSON.parse(JSON.stringify(json)));
  assertEqual(roundTripped.media_urn, arg.media_urn, 'media_urn must round-trip');
  assertEqual(roundTripped.required, arg.required, 'required must round-trip');
  assertEqual(roundTripped.arg_description, arg.arg_description, 'arg_description must round-trip');
  assertEqual(roundTripped.default_value, 400, 'numeric default_value must round-trip');
  assertEqual(JSON.stringify(roundTripped.metadata), JSON.stringify({ kind: 'example', flags: [true, false] }),
    'metadata must round-trip');
  assertEqual(roundTripped.sources.length, 2, 'sources length must round-trip');
  assertEqual(roundTripped.sources[0].cli_flag, '--name', 'cli_flag source must round-trip');
  assertEqual(roundTripped.sources[1].position, 0, 'position source must round-trip');
}

// TEST116: Test CapArg constructor methods basic and with_description create args correctly
function test116_capArgConstructors() {
  const basicArg = new CapArg(
    MEDIA_STRING, 'string',
    true,
    [new ArgSource({ cli_flag: '--name' })]
  );
  assertEqual(basicArg.media_urn, MEDIA_STRING, 'basic arg media_urn must match');
  assertEqual(basicArg.required, true, 'basic arg required must match');
  assertEqual(basicArg.sources.length, 1, 'basic arg must keep one source');
  assertEqual(basicArg.arg_description, null, 'basic arg arg_description must be absent');
  assertEqual(basicArg.default_value, null, 'basic arg default_value must be absent');

  const describedArg = new CapArg(
    MEDIA_INTEGER, 'integer',
    false,
    [new ArgSource({ position: 0 })],
    {
      arg_description: 'The count argument',
      default_value: 10
    }
  );
  assertEqual(describedArg.media_urn, MEDIA_INTEGER, 'described arg media_urn must match');
  assertEqual(describedArg.required, false, 'described arg required must match');
  assertEqual(describedArg.arg_description, 'The count argument', 'described arg description must match');
  assertEqual(describedArg.default_value, 10, 'described arg default_value must match');
}

// TEST150: JSON roundtrip
function test150_capManifestJsonSerialization() {
  const capUrn = CapUrn.fromString(test6204_Urn('extract;target=metadata'));
  const cap = new Cap(capUrn, 'Extract Metadata', ['extract-metadata']);
  cap.addArg(new CapArg('media:document;ext=pdf', 'document', true, [new ArgSource({ stdin: 'media:document;ext=pdf' })]));
  cap.addArg(new CapArg(
    'media:chunk-size;enc=utf8;numeric', 'chunk-size',
    false,
    [new ArgSource({ cli_flag: '--chunk-size' })],
    {
      arg_description: 'Chunk size',
      default_value: 400,
      metadata: { unit: 'words' }
    }
  ));
  cap.addArg(new CapArg(
    'media:bool;timestamps', 'bool',
    false,
    [new ArgSource({ cli_flag: '--timestamps' })],
    {
      arg_description: 'Include timestamps',
      default_value: false
    }
  ));

  const manifest = new CapManifest(
    'TestComponent',
    '0.1.0',
    'release',
    null,
    'A test component',
    [new CapGroup('default', [cap], [])]
  );

  manifest.author = 'Test Author';

  const json = manifest.toJSON();
  assertEqual(json.name, 'TestComponent', 'manifest name must serialize');
  assertEqual(json.author, 'Test Author', 'author must serialize');
  assert(Array.isArray(json.cap_groups), 'cap_groups must serialize');
  assertEqual(json.cap_groups.length, 1, 'cap_groups length must serialize');
  assertEqual(json.cap_groups[0].caps[0].args[1].default_value, 400, 'numeric default must serialize as number');
  assertEqual(json.cap_groups[0].caps[0].args[1].metadata.unit, 'words', 'metadata must serialize');
  assertEqual(json.cap_groups[0].caps[0].args[2].default_value, false, 'boolean default must serialize as boolean');

  const roundTripped = CapManifest.fromJSON(JSON.parse(JSON.stringify(json)));
  const decodedCap = roundTripped.allCaps()[0];
  assertEqual(roundTripped.name, manifest.name, 'manifest name must round-trip');
  assertEqual(roundTripped.author, 'Test Author', 'author must round-trip');
  assertEqual(roundTripped.cap_groups.length, 1, 'cap_groups length must round-trip');
  assertEqual(decodedCap.args[1].default_value, 400, 'numeric default must round-trip');
  assertEqual(JSON.stringify(decodedCap.args[1].metadata), JSON.stringify({ unit: 'words' }),
    'metadata must round-trip');
  assertEqual(decodedCap.args[2].default_value, false, 'boolean default must round-trip');
}

// TEST597: CapArg::with_full_definition stores all fields including optional ones
function test597_capArgWithFullDefinition() {
  const arg = new CapArg(
    MEDIA_STRING, 'string',
    true,
    [new ArgSource({ cli_flag: '--name' })],
    {
      arg_description: 'User name',
      default_value: { chunk_size: 400, timestamps: false },
      metadata: { hint: 'enter name' }
    }
  );

  assertEqual(arg.media_urn, MEDIA_STRING, 'media_urn must match');
  assertEqual(arg.required, true, 'required must match');
  assertEqual(arg.arg_description, 'User name', 'arg_description must match');
  assertEqual(JSON.stringify(arg.default_value), JSON.stringify({ chunk_size: 400, timestamps: false }),
    'object default_value must be preserved');
  assertEqual(JSON.stringify(arg.metadata), JSON.stringify({ hint: 'enter name' }),
    'metadata must be preserved');

  const roundTripped = CapArg.fromJSON(JSON.parse(JSON.stringify(arg.toJSON())));
  assertEqual(roundTripped.arg_description, 'User name', 'arg_description must round-trip');
  assertEqual(JSON.stringify(roundTripped.default_value), JSON.stringify({ chunk_size: 400, timestamps: false }),
    'object default_value must round-trip');
  assertEqual(JSON.stringify(roundTripped.metadata), JSON.stringify({ hint: 'enter name' }),
    'metadata must round-trip');
}

// ============================================================================
// cap_fab: browse-mode API used by cap-fab-renderer.js
//
// The renderer builds its browse graph by:
//   const capFab = new CapFab();
//   for each cap in /api/capabilities: capFab.addCap(cap, 'registry');
//   ... then reads capFab.edges / getOutgoing(urn) / etc.
//
// These tests lock in that specific contract. They do NOT cover
// buildFromRegistries / CapMatrix / CapBlock — all deleted with the dead
// in-process dispatch stack.
// ============================================================================

// Add a cap and check it becomes an edge with from/to nodes and carries the
// registry name we passed. This is exactly the shape the renderer depends on.
function test6206_CapFabAddCapPopulatesEdgesAndNodes() {
  const graph = new CapFab();
  const cap = makeGraphCap('media:document;ext=pdf', 'media:enc=utf8', 'PDF to Text');
  graph.addCap(cap, 'registry');

  const edges = graph.getEdges();
  assertEqual(edges.length, 1, 'Graph must have one edge after a single addCap');
  assertEqual(edges[0].fromUrn, 'media:document;ext=pdf', 'Edge fromUrn must be cap in_spec');
  assertEqual(edges[0].toUrn, 'media:enc=utf8', 'Edge toUrn must be cap out_spec');
  assertEqual(edges[0].registryName, 'registry', 'Edge must carry the registry name passed to addCap');

  const nodes = graph.getNodes();
  assert(nodes.has('media:document;ext=pdf'), 'from_spec must appear as a node');
  assert(nodes.has('media:enc=utf8'), 'to_spec must appear as a node');
}

// getOutgoing takes a concrete source URN and returns edges whose from_spec
// the source conforms to. It must NOT be a plain string lookup.
function test6208_CapFabGetOutgoingConformsToMatching() {
  const graph = new CapFab();
  graph.addCap(makeGraphCap('media:enc=utf8', 'media:embedding-vector', 'Embed text'), 'registry');

  // 'media:enc=utf8;ext=txt;text=prose' conforms to 'media:enc=utf8' — renderer relies on
  // this for the browse-mode fan-out from specific source URNs to caps that
  // accept a broader media pattern.
  const outgoingFromSpecific = graph.getOutgoing('media:enc=utf8;ext=txt;text=prose');
  assertEqual(outgoingFromSpecific.length, 1, 'Specific URN must match broader cap input');

  // The broad URN still matches its own edge.
  const outgoingFromBroad = graph.getOutgoing('media:enc=utf8');
  assertEqual(outgoingFromBroad.length, 1, 'Exact URN must match');

  // A totally unrelated URN must not match.
  const outgoingFromUnrelated = graph.getOutgoing('media:ext=png;image');
  assertEqual(outgoingFromUnrelated.length, 0, 'Unrelated URN must not match');
}

// Each edge must carry the registry name it was added with. This is how
// the renderer colours/groups edges by provenance in browse mode.
function test6224_CapFabDistinctRegistryNames() {
  const graph = new CapFab();
  graph.addCap(makeGraphCap('media:document;ext=pdf', 'media:enc=utf8', 'PDF to Text'), 'bundled-cartridges');
  graph.addCap(makeGraphCap('media:enc=utf8', 'media:embedding-vector', 'Embed'), 'cartridges');

  const edges = graph.getEdges();
  assertEqual(edges.length, 2, 'Two caps must produce two edges');

  const names = new Set(edges.map(e => e.registryName));
  assert(names.has('bundled-cartridges'), 'bundled-cartridges registry name must be preserved');
  assert(names.has('cartridges'), 'cartridges registry name must be preserved');
}

// ============================================================================
// caller.rs: TEST156-TEST159
// ============================================================================

// TEST156: Test creating StdinSource Data variant with byte vector
function test156_stdinSourceFromData() {
  const testData = new Uint8Array([0x48, 0x65, 0x6c, 0x6c, 0x6f]); // "Hello"
  const source = StdinSource.fromData(testData);
  assert(source !== null, 'Should create source');
  assertEqual(source.kind, StdinSourceKind.DATA, 'Should be DATA kind');
  assert(source.isData(), 'isData() should return true');
  assert(!source.isFileReference(), 'isFileReference() should return false');
  assertEqual(source.data, testData, 'Should store data');
}

// TEST157: Test creating StdinSource FileReference variant with all required fields
function test157_stdinSourceFromFileReference() {
  const trackedFileId = 'tracked-file-123';
  const originalPath = '/path/to/original.pdf';
  const securityBookmark = new Uint8Array([0x62, 0x6f, 0x6f, 0x6b]);
  const mediaUrn = 'media:document;ext=pdf';

  const source = StdinSource.fromFileReference(trackedFileId, originalPath, securityBookmark, mediaUrn);
  assert(source !== null, 'Should create source');
  assertEqual(source.kind, StdinSourceKind.FILE_REFERENCE, 'Should be FILE_REFERENCE kind');
  assert(!source.isData(), 'isData() should return false');
  assert(source.isFileReference(), 'isFileReference() should return true');
  assertEqual(source.trackedFileId, trackedFileId, 'Should store trackedFileId');
  assertEqual(source.originalPath, originalPath, 'Should store originalPath');
  assertEqual(source.mediaUrn, mediaUrn, 'Should store mediaUrn');
}

// TEST158: Test StdinSource Data with empty vector stores and retrieves correctly
function test158_stdinSourceWithEmptyData() {
  const emptyData = new Uint8Array(0);
  const source = StdinSource.fromData(emptyData);
  assert(source.isData(), 'Should be data source');
  assertEqual(source.data.length, 0, 'Data length should be 0');
}

// TEST159: Test StdinSource Data with binary content like PNG header bytes
function test159_stdinSourceWithBinaryContent() {
  const pngHeader = new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
  const source = StdinSource.fromData(pngHeader);
  assert(source.isData(), 'Should be data source');
  assertEqual(source.data.length, 8, 'Should have 8 bytes');
  assertEqual(source.data[0], 0x89, 'First byte should be 0x89');
  assertEqual(source.data[1], 0x50, 'Second byte should be 0x50 (P)');
}

// ============================================================================
// caller.rs: TEST274-TEST283
// ============================================================================

// TEST274: Test CapArgumentValue::new stores media_urn and raw byte value
function test274_capArgumentValueNew() {
  const arg = new CapArgumentValue('media:enc=utf8;model-spec', new Uint8Array([103, 112, 116, 45, 52]));
  assertEqual(arg.mediaUrn, 'media:enc=utf8;model-spec', 'mediaUrn must match');
  assertEqual(arg.value.length, 5, 'value must have 5 bytes');
}

// TEST275: Test CapArgumentValue::from_str converts string to UTF-8 bytes
function test275_capArgumentValueFromStr() {
  const arg = CapArgumentValue.fromStr('media:enc=utf8;string', 'hello world');
  assertEqual(arg.mediaUrn, 'media:enc=utf8;string', 'mediaUrn must match');
  assertEqual(new TextDecoder().decode(arg.value), 'hello world', 'value must decode correctly');
}

// TEST276: Test CapArgumentValue::value_as_str succeeds for UTF-8 data
function test276_capArgumentValueAsStrValid() {
  const arg = CapArgumentValue.fromStr('media:string', 'test');
  assertEqual(arg.valueAsStr(), 'test', 'valueAsStr must return test');
}

// TEST277: Test CapArgumentValue::value_as_str fails for non-UTF-8 binary data
function test277_capArgumentValueAsStrInvalidUtf8() {
  const arg = new CapArgumentValue('media:document;ext=pdf', new Uint8Array([0xFF, 0xFE, 0x80]));
  let threw = false;
  try {
    arg.valueAsStr();
  } catch (e) {
    threw = true;
  }
  assert(threw, 'non-UTF-8 data must fail on valueAsStr with fatal decoder');
}

// TEST278: Test CapArgumentValue::new with empty value stores empty vec
function test278_capArgumentValueEmpty() {
  const arg = new CapArgumentValue('media:void', new Uint8Array([]));
  assertEqual(arg.value.length, 0, 'empty value must have 0 bytes');
  assertEqual(arg.valueAsStr(), '', 'empty value as string must be empty string');
}

// TEST279-281: N/A for JS (Rust Debug/Clone/Send traits)

// TEST282: Test CapArgumentValue::from_str with Unicode string preserves all characters
function test282_capArgumentValueUnicode() {
  const arg = CapArgumentValue.fromStr('media:string', 'hello \u4e16\u754c \ud83c\udf0d');
  assertEqual(arg.valueAsStr(), 'hello \u4e16\u754c \ud83c\udf0d', 'Unicode must roundtrip');
}

// TEST283: Test CapArgumentValue with large binary payload preserves all bytes
function test283_capArgumentValueLargeBinary() {
  const data = new Uint8Array(10000);
  for (let i = 0; i < 10000; i++) {
    data[i] = i % 256;
  }
  const arg = new CapArgumentValue('media:document;ext=pdf', data);
  assertEqual(arg.value.length, 10000, 'large binary must preserve all bytes');
  assertEqual(arg.value[0], 0, 'first byte check');
  assertEqual(arg.value[255], 255, 'byte 255 check');
  assertEqual(arg.value[256], 0, 'byte 256 wraps check');
}

// ============================================================================
// standard/caps.rs: TEST304-TEST312
// ============================================================================


// TEST304: Test MEDIA_AVAILABILITY_OUTPUT constant parses as valid media URN with correct tags
function test304_mediaAvailabilityOutputConstant() {
  const urn = MediaUrn.fromString(MEDIA_AVAILABILITY_OUTPUT);
  assertEqual(urn.exactValue('fmt'), 'json', 'model-availability is a JSON record');
  assertEqual(urn.exactValue('enc'), 'utf8', 'a JSON record is UTF-8');
  assertEqual(urn.getTag('text'), undefined, 'a JSON record is not a text');
  assert(urn.isRecord(), 'model-availability must be record');
  const reparsed = MediaUrn.fromString(urn.toString());
  assert(urn.conformsTo(reparsed), 'roundtrip must match original');
}

// TEST305: Test MEDIA_PATH_OUTPUT constant parses as valid media URN with correct tags
function test305_mediaPathOutputConstant() {
  const urn = MediaUrn.fromString(MEDIA_PATH_OUTPUT);
  assertEqual(urn.exactValue('fmt'), 'json', 'model-path is a JSON record');
  assertEqual(urn.exactValue('enc'), 'utf8', 'a JSON record is UTF-8');
  assertEqual(urn.getTag('text'), undefined, 'a JSON record is not a text');
  assert(urn.isRecord(), 'model-path must be record');
  const reparsed = MediaUrn.fromString(urn.toString());
  assert(urn.conformsTo(reparsed), 'roundtrip must match original');
}

// TEST306: Test MEDIA_AVAILABILITY_OUTPUT and MEDIA_PATH_OUTPUT are distinct URNs
function test306_availabilityAndPathOutputDistinct() {
  assert(MEDIA_AVAILABILITY_OUTPUT !== MEDIA_PATH_OUTPUT, 'Must be distinct');
  const avail = TaggedUrn.fromString(MEDIA_AVAILABILITY_OUTPUT);
  const path = TaggedUrn.fromString(MEDIA_PATH_OUTPUT);
  let matchResult;
  try {
    matchResult = avail.conformsTo(path);
  } catch (e) {
    matchResult = false;
  }
  assert(!matchResult, 'availability must not conform to path');
}

// TEST307: Test model_availability_urn builds valid cap URN with correct op and media defs
function test307_modelAvailabilityUrn() {
  const urn = modelAvailabilityUrn();
  assert(urn.hasMarkerTag('model-availability'), 'Must have model-availability marker');
  const inSpec = TaggedUrn.fromString(urn.getInSpec());
  const expectedIn = TaggedUrn.fromString(MEDIA_MODEL_SPEC);
  assert(inSpec.conformsTo(expectedIn), 'input must conform to MEDIA_MODEL_SPEC');
  const outSpec = TaggedUrn.fromString(urn.getOutSpec());
  const expectedOut = TaggedUrn.fromString(MEDIA_AVAILABILITY_OUTPUT);
  assert(outSpec.conformsTo(expectedOut), 'output must conform to MEDIA_AVAILABILITY_OUTPUT');
}

// TEST308: Test model_path_urn builds valid cap URN with correct op and media defs
function test308_modelPathUrn() {
  const urn = modelPathUrn();
  assert(urn.hasMarkerTag('model-path'), 'Must have model-path marker');
  const inSpec = TaggedUrn.fromString(urn.getInSpec());
  const expectedIn = TaggedUrn.fromString(MEDIA_MODEL_SPEC);
  assert(inSpec.conformsTo(expectedIn), 'input must conform to MEDIA_MODEL_SPEC');
  const outSpec = TaggedUrn.fromString(urn.getOutSpec());
  const expectedOut = TaggedUrn.fromString(MEDIA_PATH_OUTPUT);
  assert(outSpec.conformsTo(expectedOut), 'output must conform to MEDIA_PATH_OUTPUT');
}

// TEST309: Test model_availability_urn and model_path_urn produce distinct URNs
function test309_modelAvailabilityAndPathAreDistinct() {
  const avail = modelAvailabilityUrn();
  const path = modelPathUrn();
  assert(avail.toString() !== path.toString(), 'availability and path must be distinct');
}

// TEST310: llm_generate_text_urn() produces a valid cap URN with a prose input and a `.txt` of prose for its output.
function test310_llmGenerateTextUrn() {
  const urn = llmGenerateTextUrn();
  assert(urn.hasMarkerTag('generate-text'), 'Must have generate-text marker');
  assert(urn.hasMarkerTag('llm'), 'Must have llm tag');
  assert(urn.hasMarkerTag('ml-model'), 'Must have ml-model tag');
  assert(MediaUrn.fromString(urn.getInSpec()).isEquivalent(MediaUrn.fromString(MEDIA_PLAIN_TEXT)),
    'in_spec must be MEDIA_PLAIN_TEXT');
  assert(MediaUrn.fromString(urn.getOutSpec()).isEquivalent(MediaUrn.fromString(MEDIA_TXT)),
    'out_spec must be MEDIA_TXT');
}

// TEST312: Test all URN builders produce parseable cap URNs
function test312_allUrnBuildersProduceValidUrns() {
  const avail = modelAvailabilityUrn();
  const path = modelPathUrn();
  const llmGen = llmGenerateTextUrn();

  const parsedAvail = CapUrn.fromString(avail.toString());
  assert(parsedAvail !== null, 'modelAvailabilityUrn must be parseable');
  const parsedPath = CapUrn.fromString(path.toString());
  assert(parsedPath !== null, 'modelPathUrn must be parseable');
  const parsedLlmGen = CapUrn.fromString(llmGen.toString());
  assert(parsedLlmGen !== null, 'llmGenerateTextUrn must be parseable');
}

// TEST7460: every capdag library reads the standard cap URNs capdag-go
// writes: each one its fixture holds parses as a cap URN
function test7460_everyLibraryReadsTheStandardCapUrnsGoWrites() {
  const held = JSON.parse(fs.readFileSync(path.join(here, 'fixtures', 'standard_caps', 'go.json'), 'utf8'));
  const names = Object.keys(held);
  assert(names.length > 0, 'the fixture holds the standard caps capdag-go writes');
  for (const name of names) {
    try {
      CapUrn.fromString(held[name]);
    } catch (err) {
      throw new Error(`the standard cap ${name} parses: ${held[name]}: ${err.message}`);
    }
  }
}

// ============================================================================
// Additional JS-specific tests (media URN resolution, Cap JSON)
// ============================================================================

// These tests cover JS-specific functionality not in the Rust numbering scheme
// but are important for capdag-js correctness.

// TEST6242: J s resolve media urn from specs
function test6242_JS_resolveMediaUrnFromSpecs() {
  const mediaDefs = [
    { urn: MEDIA_STRING, media_type: 'text/plain', title: 'String', profile_uri: 'https://capdag.com/schema/str' },
    { urn: 'media:custom', media_type: 'application/json', title: 'Custom Output', schema: { type: 'object' } }
  ];
  const strSpec = onlyDefinition(resolveMediaUrn(MEDIA_STRING, mediaDefs));
  assertEqual(strSpec.contentType, 'text/plain', 'Should resolve string spec');
  const outputSpec = onlyDefinition(resolveMediaUrn('media:custom', mediaDefs));
  assertEqual(outputSpec.contentType, 'application/json', 'Should resolve custom spec');
  assert(outputSpec.schema !== null, 'Should have schema');
}

// TEST6246: J s cap j s o n serialization
function test6246_JS_capJSONSerialization() {
  const urn = CapUrn.fromString(test6204_Urn('test'));
  const cap = new Cap(urn, 'Test Cap', ['test_command']);
  cap.arguments = {
    required: [{ name: 'input', media_urn: MEDIA_STRING }],
    optional: []
  };
  cap.addOutput(new CapOutput('media:custom', 'custom', 'Test output'));

  const json = cap.toJSON();
  assertEqual(typeof json.urn, 'string', 'URN should be string');
  assert(json.media_defs === undefined, 'Cap JSON must not contain media_defs (registry-resolved)');

  const restored = Cap.fromJSON(json);
  assertEqual(restored.urn.getInSpec(), MEDIA_VOID, 'Should restore inSpec');
  assertEqual(restored.urn.getOutSpec(), MEDIA_OBJECT, 'Should restore outSpec');
}

// JS round-trip for the documentation field on Cap. Mirrors TEST920 in
// capdag/src/cap/definition.rs — the body is non-trivial (newlines,
// backticks, embedded quotes, Unicode) so escaping mismatches between
// JSON.stringify on this side and the Rust serializer on the other side
// surface as failures here.
function test6249_JS_capDocumentationRoundTrip() {
  const urn = CapUrn.fromString(test6204_Urn('documented'));
  const cap = new Cap(urn, 'Documented Cap', ['documented']);
  const body = '# Documented Cap\r\n\nDoes the thing.\n\n```bash\necho "hi"\n```\n\nSee also: \u2605\n';
  cap.setDocumentation(body);
  assertEqual(cap.getDocumentation(), body, 'Setter must store the body verbatim');

  const json = cap.toJSON();
  assertEqual(json.documentation, body, 'toJSON must include documentation when set');

  // Stringify and parse to simulate writing to disk and reading back.
  const wireJson = JSON.parse(JSON.stringify(json));
  const restored = Cap.fromJSON(wireJson);
  assertEqual(restored.getDocumentation(), body, 'fromJSON must preserve documentation body verbatim');
  assert(restored.equals(cap), 'Round-tripped cap must equal the original');
}

// When documentation is null, toJSON must omit the field entirely. This
// matches the Rust serializer's skip-when-None semantics and the ObjC
// toDictionary behaviour. A regression where null is emitted as
// `documentation: null` would break the symmetric round-trip with Rust
// (which has no null sentinel) and pollute generated JSON.
function test6253_JS_capDocumentationOmittedWhenNull() {
  const urn = CapUrn.fromString(test6204_Urn('undocumented'));
  const cap = new Cap(urn, 'Undocumented Cap', ['undocumented']);
  assertEqual(cap.getDocumentation(), null, 'Default documentation must be null');

  const json = cap.toJSON();
  assert(!('documentation' in json), 'toJSON must omit documentation key when null');

  // fromJSON of a missing key must yield null, not undefined or empty string.
  const restored = Cap.fromJSON(JSON.parse(JSON.stringify(json)));
  assertEqual(restored.getDocumentation(), null, 'Missing documentation must round-trip as null');

  // Empty-string body is treated as absent (matches the resolver's
  // non-empty-string-only rule). This catches code paths that would store
  // an empty string and then emit it as a literal field.
  cap.setDocumentation('');
  assertEqual(cap.getDocumentation(), null, 'Empty string must collapse to null');
}

// Documentation propagates from a mediaDefs definition through
// resolveMediaUrn into the resolved MediaDef. Mirrors TEST924 on the Rust
// side. This is the path every UI consumer uses, so a break here makes the
// new field invisible everywhere downstream.
function test6257_JS_mediaDefDocumentationPropagatesThroughResolve() {
  const body = '## Markdown body\n\nWith `code` and a [link](https://example.com).';
  const mediaDefs = [
    {
      urn: 'media:doc-test;enc=utf8',
      media_type: 'text/plain',
      title: 'Documented',
      description: 'short desc',
      documentation: body
    }
  ];

  const resolved = onlyDefinition(resolveMediaUrn('media:doc-test;enc=utf8', mediaDefs));
  assertEqual(resolved.documentation, body, 'documentation must propagate into MediaDef');
  // The short description must remain distinct from the long markdown
  // body — they are different fields with different semantics.
  assertEqual(resolved.description, 'short desc', 'description must remain distinct from documentation');

  // Missing documentation must collapse to null, not '' or undefined.
  const noDoc = onlyDefinition(resolveMediaUrn('media:doc-test;enc=utf8', [
    { urn: 'media:doc-test;enc=utf8', media_type: 'text/plain', title: 'No Doc' }
  ]));
  assertEqual(noDoc.documentation, null, 'Missing documentation must resolve to null');

  const emptyDoc = onlyDefinition(resolveMediaUrn('media:doc-test;enc=utf8', [
    { urn: 'media:doc-test;enc=utf8', media_type: 'text/plain', title: 'Empty', documentation: '' }
  ]));
  assertEqual(emptyDoc.documentation, null, 'Empty documentation string must collapse to null');
}

// TEST6261: J s stdin source kind constants
function test6261_JS_stdinSourceKindConstants() {
  assert(StdinSourceKind.DATA !== undefined, 'DATA kind should be defined');
  assert(StdinSourceKind.FILE_REFERENCE !== undefined, 'FILE_REFERENCE kind should be defined');
  assert(StdinSourceKind.DATA !== StdinSourceKind.FILE_REFERENCE, 'Kind values should be distinct');
}

// TEST6265: J s stdin source null data
function test6265_JS_stdinSourceNullData() {
  const source = StdinSource.fromData(null);
  assert(source !== null, 'Should create source');
  assert(source.isData(), 'Should be data source');
  assertEqual(source.data, null, 'Data should be null');
}

// TEST6269: J s media def construction
function test6269_JS_mediaDefConstruction() {
  const spec1 = new MediaDef('text/plain', 'https://capdag.com/schema/str', null, 'String', null, 'media:string');
  assertEqual(spec1.contentType, 'text/plain', 'Should have content type');
  assertEqual(spec1.profile, 'https://capdag.com/schema/str', 'Should have profile');
  assertEqual(spec1.title, 'String', 'Should have title');
  assertEqual(spec1.mediaUrn, 'media:string', 'Should have mediaUrn');

  const spec2 = new MediaDef('application/octet-stream', null, null, 'Binary', null, 'media:binary');
  assertEqual(spec2.profile, null, 'Should have null profile');
}

// =============================================================================
// Cartridge Repository Tests (TEST320-TEST335)
// =============================================================================

// Sample registry for testing — the channel-partitioned schema this build reads.
//
// Both `release` and `nightly` are always present. We populate the
// release channel with two cartridges (pdf + txt) for the bulk of the
// tests, and add one nightly entry so isolation tests have something
// to assert on. Tests that need an empty channel use literals inline.
const sampleRegistry = {
  schemaVersion: '10.0',
  registryVersion: 6,
  lastUpdated: '2026-02-07T16:48:28Z',
  registryUrl: 'https://test.example/cartridges',
  fabricRegistryUrl: 'https://fabric.test',
  channels: {
    release: { cartridges: {
    pdfcartridge: {
      name: 'pdfcartridge',
      description: 'PDF document processor',
      author: 'test-author',
      pageUrl: 'https://example.com/pdf',
      teamId: 'P336JK947M',
      minAppVersion: '1.0.0',
      categories: ['document'],
      tags: ['pdf', 'extractor'],
      cap_groups: [
        {
          name: 'pdf-processing',
          adapter_urns: ['media:document;ext=pdf'],
          caps: [
            {
              urn: 'cap:in="media:document;ext=pdf";disbind;out="media:disbound-page;enc=utf8;list"',
              title: 'Disbind PDF',
              description: 'Extract pages'
            },
            {
              urn: 'cap:in="media:document;ext=pdf";extract-metadata;out="media:enc=utf8;file-metadata;record"',
              title: 'Extract Metadata',
              description: 'Get PDF metadata'
            }
          ]
        }
      ],
      latestVersion: '0.81.5325',
      versions: {
        '0.81.5325': {
          releaseDate: '2026-02-07T16:40:28Z',
          changelog: ['Initial release'],
          minAppVersion: '1.0.0',
          builds: [{
            platform: 'darwin-arm64',
            fabricManifestVersion: 23,
            packages: [{
              name: 'pdfcartridge-0.81.5325.pkg',
              url: 'https://cartridges.machinefabric.com/pdfcartridge/0.81.5325/pdfcartridge-0.81.5325.pkg',
              sha256: '9b68724eb9220ecf01e8ed4f5f80c594fbac2239bc5bf675005ec882ecc5eba0',
              size: 5187485,
              format: 'pkg'
            }]
          }]
        }
      }
    },
    txtcartridge: {
      name: 'txtcartridge',
      description: 'Text file processor',
      author: 'test-author',
      pageUrl: 'https://example.com/txt',
      teamId: 'P336JK947M',
      minAppVersion: '1.0.0',
      categories: ['text'],
      tags: ['txt', 'text'],
      cap_groups: [
        {
          name: 'text-processing',
          adapter_urns: ['media:enc=utf8;ext=txt;text=prose'],
          caps: [
            {
              urn: 'cap:in="media:enc=utf8;ext=txt;text=prose";disbind;out="media:disbound-page;enc=utf8;list"',
              title: 'Disbind Text',
              description: 'Extract text pages'
            }
          ]
        }
      ],
      latestVersion: '0.54.6408',
      versions: {
        '0.54.6408': {
          releaseDate: '2026-02-07T17:44:00Z',
          changelog: ['First version'],
          minAppVersion: '1.0.0',
          builds: [{
            platform: 'darwin-arm64',
            fabricManifestVersion: 23,
            packages: [{
              name: 'txtcartridge-0.54.6408.pkg',
              url: 'https://cartridges.machinefabric.com/txtcartridge/0.54.6408/txtcartridge-0.54.6408.pkg',
              sha256: 'abc123',
              size: 821000,
              format: 'pkg'
            }]
          }]
        }
      }
    }
    } },
    nightly: { cartridges: {
      jsoncartridge: {
        name: 'jsoncartridge',
        description: 'JSON tooling — nightly only',
        author: 'test-author',
        pageUrl: 'https://example.com/json',
        teamId: 'P336JK947M',
        minAppVersion: '1.0.0',
        categories: ['data'],
        tags: ['json'],
        cap_groups: [
          {
            name: 'json-processing',
            adapter_urns: ['media:json'],
            caps: [
              {
                urn: 'cap:in="media:json";pretty;out="media:enc=utf8;fmt=json"',
                title: 'Pretty Print JSON',
                description: 'Format JSON',
                command: 'pretty'
              }
            ]
          }
        ],
        latestVersion: '0.1.0',
        versions: {
          '0.1.0': {
            releaseDate: '2026-04-01T00:00:00Z',
            changelog: ['Initial nightly'],
            minAppVersion: '1.0.0',
            builds: [{
              platform: 'darwin-arm64',
              fabricManifestVersion: 23,
              packages: [{
                name: 'jsoncartridge-0.1.0.pkg',
                url: 'https://cartridges.machinefabric.com/nightly/jsoncartridge/0.1.0/jsoncartridge-0.1.0.pkg',
                sha256: 'deadbeef',
                size: 100000,
                format: 'pkg'
              }]
            }]
          }
        }
      }
    } }
  }
};

// TEST320-335: CartridgeRepoServer and CartridgeRepoClient tests
function test320_cartridgeInfoConstruction() {
  const data = {
    id: 'testcartridge',
    name: 'Test Cartridge',
    registryUrl: 'https://test.example/cartridges',
    channel: 'release',
    version: '1.0.0',
    description: 'A test',
    teamId: 'TEAM123',
    signedAt: '2026-01-01',
    cap_groups: [{
      name: 'test-group',
      adapter_urns: ['media:void'],
      caps: [{urn: 'cap:in="media:void";test;out="media:void"', title: 'Test', description: ''}]
    }],
    versions: {
      '1.0.0': {
        releaseDate: '2026-01-01',
        changelog: ['Initial'],
        minAppVersion: '1.0.0',
        builds: [{platform: 'darwin-arm64', fabricManifestVersion: 23, packages: [{name: 'test-1.0.0.pkg', url: 'https://cartridges.machinefabric.com/testcartridge/1.0.0/test-1.0.0.pkg', sha256: 'abc123', size: 100, format: 'pkg'}]}]
      }
    },
    availableVersions: ['1.0.0']
  };
  const cartridge = new CartridgeInfo(data);
  assert(cartridge.id === 'testcartridge', 'ID should match');
  assert(cartridge.teamId === 'TEAM123', 'Team ID should match');
  assert(cartridge.cap_groups.length === 1, 'Should have 1 cap_group');
  assert(cartridge.cap_groups[0].caps[0].urn === 'cap:in="media:void";test;out="media:void"', 'Cap URN should match');
  assert(cartridge.allCaps().length === 1, 'allCaps() should return 1 cap');
}

// TEST321: CartridgeInfo.is_signed() returns true when signature (team_id + signed_at) is present, false when either is empty.
function test321_cartridgeInfoIsSigned() {
  const signed = new CartridgeInfo({id: 'test', registryUrl: 'https://test.example/cartridges', channel: 'release', teamId: 'TEAM', signedAt: '2026-01-01', cap_groups: []});
  assert(signed.isSigned() === true, 'Cartridge with teamId and signedAt should be signed');

  const unsigned1 = new CartridgeInfo({id: 'test', registryUrl: 'https://test.example/cartridges', channel: 'release', teamId: '', signedAt: '2026-01-01', cap_groups: []});
  assert(unsigned1.isSigned() === false, 'Cartridge without teamId should not be signed');

  const unsigned2 = new CartridgeInfo({id: 'test', registryUrl: 'https://test.example/cartridges', channel: 'release', teamId: 'TEAM', signedAt: '', cap_groups: []});
  assert(unsigned2.isSigned() === false, 'Cartridge without signedAt should not be signed');
}

// TEST323: CartridgeRepoServer requires the schema this build reads (10.0)
// and rejects older.
function test323_cartridgeRepoServerValidateRegistry() {
  // Valid registry
  const server = new CartridgeRepoServer(sampleRegistry);
  assert(server.registry.schemaVersion === '10.0', 'Should accept v10.0 registry');

  // Invalid schema version (9.0 is no longer accepted)
  let threw = false;
  try {
    new CartridgeRepoServer({ ...sampleRegistry, schemaVersion: '9.0' });
  } catch (e) {
    threw = true;
    assert(e.message.includes('10.0'), 'Should reject pre-10.0 schema and mention required version');
  }
  assert(threw, 'Should throw for v9.0 schema');

  // A registry of another regime version (the one before this build's) is
  // refused, not reinterpreted.
  threw = false;
  try {
    new CartridgeRepoServer({ ...sampleRegistry, registryVersion: 5 });
  } catch (e) {
    threw = true;
    assert(e.message.includes('cartridge registry version') && e.message.includes('v6'), 'Should reject registry version 5 and name v6: ' + e.message);
  }
  assert(threw, 'Should throw for registry version 5');

  // Missing channels object
  threw = false;
  try {
    new CartridgeRepoServer({schemaVersion: '10.0', registryVersion: 6, fabricRegistryUrl: 'https://fabric.test', registryUrl: 'https://test.example/cartridges'});
  } catch (e) {
    threw = true;
    assert(e.message.includes('channels'), 'Should reject missing channels');
  }
  assert(threw, 'Should throw for missing channels');

  // Missing one of the two required channels
  threw = false;
  try {
    new CartridgeRepoServer({schemaVersion: '10.0', registryVersion: 6, fabricRegistryUrl: 'https://fabric.test', registryUrl: 'https://test.example/cartridges', channels: {release: {cartridges: {}}}});
  } catch (e) {
    threw = true;
    assert(e.message.includes('nightly'), 'Should require nightly channel');
  }
  assert(threw, 'Should throw when nightly channel is missing');
}

// TEST324: CartridgeRepoServer transforms a v4.0 entry into a flat CartridgeInfo, preserving cap_groups verbatim.
function test324_cartridgeRepoServerTransformToArray() {
  const server = new CartridgeRepoServer(sampleRegistry);
  const cartridges = server.transformToCartridgeArray();

  assert(Array.isArray(cartridges), 'Should return array');
  assert(cartridges.length === 3, 'Should have 3 cartridges across both channels');

  const pdf = cartridges.find(p => p.id === 'pdfcartridge');
  assert(pdf !== undefined, 'Should include pdfcartridge');
  assert(pdf.version === '0.81.5325', 'Should have latest version');
  assert(pdf.teamId === 'P336JK947M', 'Should have teamId');
  assert(pdf.signedAt === '2026-02-07T16:40:28Z', 'Should have signedAt from releaseDate');
  assert(pdf.channel === 'release', 'pdfcartridge should be in release channel');
  assert(pdf.versions !== undefined, 'Should have versions');
  assert(pdf.versions['0.81.5325'] !== undefined, 'Should have version data');
  assert(pdf.versions['0.81.5325'].builds.length === 1, 'Should have 1 build');
  assert(pdf.versions['0.81.5325'].builds[0].platform === 'darwin-arm64', 'Should have correct platform');
  assert(pdf.versions['0.81.5325'].builds[0].packages[0].name === 'pdfcartridge-0.81.5325.pkg', 'Should have package name');
  assert(pdf.versions['0.81.5325'].builds[0].packages[0].sha256 === '9b68724eb9220ecf01e8ed4f5f80c594fbac2239bc5bf675005ec882ecc5eba0', 'Should have package SHA256');
  assert(Array.isArray(pdf.availableVersions), 'Should have availableVersions array');
  assert(pdf.availableVersions.includes('0.81.5325'), 'Should include latest version');
  assert(Array.isArray(pdf.cap_groups), 'Should have cap_groups array');
  assert(pdf.cap_groups.length === 1, 'Should have 1 cap_group');
  assert(pdf.cap_groups[0].caps.length === 2, 'Should have 2 caps in the group');

  const json = cartridges.find(p => p.id === 'jsoncartridge');
  assert(json !== undefined, 'Should include jsoncartridge from nightly channel');
  assert(json.channel === 'nightly', 'jsoncartridge should be in nightly channel');

  // Release entries come before nightly so any UI that paints in
  // iteration order surfaces the user-facing channel first.
  const firstNightlyIdx = cartridges.findIndex(c => c.channel === 'nightly');
  const lastReleaseIdx = cartridges.map(c => c.channel).lastIndexOf('release');
  assert(firstNightlyIdx > lastReleaseIdx, 'Release entries must precede nightly entries');
}

// TEST325: get_cartridges() wraps the transformed array in the response envelope.
function test325_cartridgeRepoServerGetCartridges() {
  const server = new CartridgeRepoServer(sampleRegistry);
  const response = server.getCartridges();

  assert(response.cartridges !== undefined, 'Should have cartridges field');
  assert(Array.isArray(response.cartridges), 'Cartridges should be array');
  assert(response.cartridges.length === 3, 'Should have 3 cartridges total');
  assert(response.cartridges.every(c => c.channel === 'release' || c.channel === 'nightly'),
    'Every cartridge must carry a channel');
}

// TEST326: get_cartridge_by_id requires a channel and returns Some for a known (channel, id), None otherwise. The same id looked up in the wrong channel must miss — channels are independent namespaces.
function test326_cartridgeRepoServerGetCartridgeById() {
  const server = new CartridgeRepoServer(sampleRegistry);

  const pdf = server.getCartridgeById('release', 'pdfcartridge');
  assert(pdf !== undefined, 'Should find pdfcartridge in release');
  assert(pdf.id === 'pdfcartridge', 'Should have correct ID');
  assert(pdf.channel === 'release', 'Should report release channel');

  const json = server.getCartridgeById('nightly', 'jsoncartridge');
  assert(json !== undefined, 'Should find jsoncartridge in nightly');
  assert(json.channel === 'nightly', 'Should report nightly channel');

  const wrongChannel = server.getCartridgeById('nightly', 'pdfcartridge');
  assert(wrongChannel === undefined, 'pdf not in nightly — channels are independent');

  const notFound = server.getCartridgeById('release', 'nonexistent');
  assert(notFound === undefined, 'Should return undefined for missing cartridge');

  let threw = false;
  try {
    server.getCartridgeById('staging', 'pdfcartridge');
  } catch (e) {
    threw = true;
    assert(e.message.includes('release') && e.message.includes('nightly'),
      'Should reject invalid channel value');
  }
  assert(threw, 'Should throw for invalid channel');
}

// TEST327: search_cartridges matches against name/description/tags and cap titles, but never against cap URN strings.
function test327_cartridgeRepoServerSearchCartridges() {
  const server = new CartridgeRepoServer(sampleRegistry);

  const pdfResults = server.searchCartridges('pdf');
  assert(pdfResults.length === 1, 'Should find 1 PDF cartridge');
  assert(pdfResults[0].id === 'pdfcartridge', 'Should find pdfcartridge');

  const metadataResults = server.searchCartridges('metadata');
  assert(metadataResults.length === 1, 'Should find cartridge by cap title');

  // Search must reach into the nightly channel too — channels are not
  // a search-time filter.
  const jsonResults = server.searchCartridges('json');
  assert(jsonResults.length === 1, 'Should reach nightly cartridges');
  assert(jsonResults[0].channel === 'nightly', 'Should report nightly channel');

  const noResults = server.searchCartridges('nonexistent');
  assert(noResults.length === 0, 'Should return empty for no matches');
}

// TEST328: CartridgeRepoServer.getCartridgesByCategory() filters
// cartridges by category across both channels.
function test328_cartridgeRepoServerGetByCategory() {
  const server = new CartridgeRepoServer(sampleRegistry);

  const docCartridges = server.getCartridgesByCategory('document');
  assert(docCartridges.length === 1, 'Should find 1 document cartridge');
  assert(docCartridges[0].id === 'pdfcartridge', 'Should be pdfcartridge');

  const textCartridges = server.getCartridgesByCategory('text');
  assert(textCartridges.length === 1, 'Should find 1 text cartridge');
  assert(textCartridges[0].id === 'txtcartridge', 'Should be txtcartridge');

  const dataCartridges = server.getCartridgesByCategory('data');
  assert(dataCartridges.length === 1, 'Category lookup should reach the nightly channel too');
  assert(dataCartridges[0].channel === 'nightly', 'Should be the nightly entry');
}

// TEST329: CartridgeRepoServer.getCartridgesByCap() parses the input
// URN and matches each declared cap via `conformsTo`. Tag-order
// differences resolve because matching is order-theoretic, not string.
function test329_cartridgeRepoServerGetByCap() {
  const server = new CartridgeRepoServer(sampleRegistry);

  const disbindCap = 'cap:in="media:document;ext=pdf";disbind;out="media:disbound-page;enc=utf8;list"';
  const cartridges = server.getCartridgesByCap(disbindCap);

  assert(cartridges.length === 1, 'Should find 1 cartridge with this cap');
  assert(cartridges[0].id === 'pdfcartridge', 'Should be pdfcartridge');

  const metadataCap = 'cap:in="media:document;ext=pdf";extract-metadata;out="media:enc=utf8;file-metadata;record"';
  const metadataCartridges = server.getCartridgesByCap(metadataCap);
  assert(metadataCartridges.length === 1, 'Should find metadata cap');
}

// TEST330: CartridgeRepoClient updates its local cache keyed by
// "<channel>:<id>". The cache holds release and nightly entries
// independently — the same id is allowed in both.
function test330_cartridgeRepoClientUpdateCache() {
  const client = new CartridgeRepoClient(3600);
  const server = new CartridgeRepoServer(sampleRegistry);
  const cartridges = server.transformToCartridgeArray().map(p => new CartridgeInfo(p));

  // Cache key is the registry URL the cartridges carry — mismatching
  // it would orphan the entries (the new cache key is
  // <registryUrl>:<channel>:<id>). The sampleRegistry stamps every
  // entry with 'https://test.example/cartridges'.
  const REGISTRY_URL = 'https://test.example/cartridges';
  client.updateCache(REGISTRY_URL, cartridges);

  const cache = client.caches.get(REGISTRY_URL);
  assert(cache !== undefined, 'Cache should exist');
  assert(cache.cartridges.size === 3, 'Should have 3 cartridges in cache (2 release + 1 nightly)');
  assert(
    cache.cartridges.has(`${REGISTRY_URL}:release:pdfcartridge`),
    'Should key by <registryUrl>:<channel>:<id>'
  );
  assert(
    cache.cartridges.has(`${REGISTRY_URL}:nightly:jsoncartridge`),
    'Should hold nightly entry independently'
  );
  assert(cache.capToCartridges.size > 0, 'Should have cap mappings');
}

// TEST331: CartridgeRepoClient.getSuggestionsForCap() returns cartridge
// suggestions with channel propagated onto each suggestion.
function test331_cartridgeRepoClientGetSuggestions() {
  const client = new CartridgeRepoClient(3600);
  const server = new CartridgeRepoServer(sampleRegistry);
  const cartridges = server.transformToCartridgeArray().map(p => new CartridgeInfo(p));

  client.updateCache('https://example.com/api/cartridges', cartridges);

  const disbindCap = 'cap:in="media:document;ext=pdf";disbind;out="media:disbound-page;enc=utf8;list"';
  const suggestions = client.getSuggestionsForCap(disbindCap);

  assert(suggestions.length === 1, 'Should find 1 suggestion');
  assert(suggestions[0].cartridgeId === 'pdfcartridge', 'Should suggest pdfcartridge');
  assert(suggestions[0].channel === 'release', 'Channel must propagate from cache');
  // The returned capUrn is the canonical (normalized) form. Compare via
  // tagged-URN equivalence rather than string equality so a tag-order
  // difference between the request and the canonical form is tolerated.
  const requested = CapUrn.fromString(disbindCap);
  const returned = CapUrn.fromString(suggestions[0].capUrn);
  assert(returned.isEquivalent(requested), 'Should have equivalent cap URN');
  assert(suggestions[0].capTitle === 'Disbind PDF', 'Should have cap title');

  // Nightly cap should also surface a suggestion, with channel set to nightly.
  const prettyCap = 'cap:in="media:json";pretty;out="media:enc=utf8;fmt=json"';
  const nightlySuggestions = client.getSuggestionsForCap(prettyCap);
  assert(nightlySuggestions.length === 1, 'Should find nightly cap suggestion');
  assert(nightlySuggestions[0].channel === 'nightly', 'Should report nightly channel');
}

// TEST332: get_cartridge requires a (channel, id) pair and returns the cached entry for known pairs, None otherwise. The same id in the wrong channel must miss.
function test332_cartridgeRepoClientGetCartridge() {
  const client = new CartridgeRepoClient(3600);
  const server = new CartridgeRepoServer(sampleRegistry);
  const cartridges = server.transformToCartridgeArray().map(p => new CartridgeInfo(p));

  const REGISTRY_URL = 'https://test.example/cartridges';
  client.updateCache(REGISTRY_URL, cartridges);

  const cartridge = client.getCartridge(REGISTRY_URL, 'release', 'pdfcartridge');
  assert(cartridge !== null && cartridge !== undefined, 'Should find cartridge in release');
  assert(cartridge.id === 'pdfcartridge', 'Should have correct ID');
  assert(cartridge.channel === 'release', 'Should report release channel');
  assert(cartridge.registryUrl === REGISTRY_URL, 'Should report registry URL');

  const json = client.getCartridge(REGISTRY_URL, 'nightly', 'jsoncartridge');
  assert(json !== null && json !== undefined, 'Should find nightly entry');
  assert(json.channel === 'nightly', 'Should report nightly channel');

  const wrongChannel = client.getCartridge(REGISTRY_URL, 'nightly', 'pdfcartridge');
  assert(wrongChannel === undefined || wrongChannel === null,
    'Should miss when looking up release id in nightly channel');

  const notFound = client.getCartridge(REGISTRY_URL, 'release', 'nonexistent');
  assert(notFound === undefined || notFound === null, 'Should miss for unknown id');

  // Two URLs that look similar but differ byte-wise are distinct
  // registries — looking up one cartridge under the other's URL
  // misses, even if id+channel match.
  const wrongRegistry = client.getCartridge(
    'https://other.example/manifest', 'release', 'pdfcartridge'
  );
  assert(wrongRegistry === undefined || wrongRegistry === null,
    'Should miss when looking up under a different registry URL');

  let threw = false;
  try {
    client.getCartridge(REGISTRY_URL, 'staging', 'pdfcartridge');
  } catch (e) {
    threw = true;
  }
  assert(threw, 'Should throw for invalid channel');
}

// TEST333: get_all_available_caps returns the deduplicated set of normalized URNs across cartridges.
function test333_cartridgeRepoClientGetAllCaps() {
  const client = new CartridgeRepoClient(3600);
  const server = new CartridgeRepoServer(sampleRegistry);
  const cartridges = server.transformToCartridgeArray().map(p => new CartridgeInfo(p));

  client.updateCache('https://example.com/api/cartridges', cartridges);

  const caps = client.getAllAvailableCaps();
  assert(Array.isArray(caps), 'Should return array');
  // 2 caps from pdfcartridge + 1 from txtcartridge + 1 from
  // jsoncartridge (nightly) = 4 unique caps.
  assert(caps.length === 4, `Should have 4 unique caps, got ${caps.length}`);
  assert(caps.every(c => typeof c === 'string'), 'All caps should be strings');
}

// TEST334: needs_sync returns true on an empty cache, false right after a successful update.
function test334_cartridgeRepoClientNeedsSync() {
  const client = new CartridgeRepoClient(1); // 1 second TTL
  const server = new CartridgeRepoServer(sampleRegistry);
  const cartridges = server.transformToCartridgeArray().map(p => new CartridgeInfo(p));

  const urls = ['https://example.com/api/cartridges'];

  // Should need sync initially
  assert(client.needsSync(urls) === true, 'Should need sync with empty cache');

  // Update cache
  client.updateCache(urls[0], cartridges);

  // Should not need sync immediately
  assert(client.needsSync(urls) === false, 'Should not need sync right after update');
}

// TEST335: Round-trip: server produces a v7.0 response, client consumes
// it, channel provenance is preserved end-to-end.
function test335_cartridgeRepoServerClientIntegration() {
  // Server creates API response
  const server = new CartridgeRepoServer(sampleRegistry);
  const apiResponse = server.getCartridges();

  // Client consumes API response
  const client = new CartridgeRepoClient(3600);
  const cartridges = apiResponse.cartridges.map(p => new CartridgeInfo(p));
  const REGISTRY_URL = 'https://test.example/cartridges';
  client.updateCache(REGISTRY_URL, cartridges);

  // Client can find cartridge by (registryUrl, channel, id)
  const cartridge = client.getCartridge(REGISTRY_URL, 'release', 'pdfcartridge');
  assert(cartridge !== null && cartridge !== undefined, 'Client should find cartridge from server data');
  assert(cartridge.isSigned(), 'Cartridge should be signed');
  assert(cartridge.channel === 'release', 'Should report release channel');
  assert(cartridge.registryUrl === REGISTRY_URL, 'Should report registry URL');
  assertEqual(cartridge.resolveForHost('darwin-arm64', '2.41', 23).resolvedVersion, cartridge.version, 'Cartridge should have a darwin-arm64 build for manifest 23');

  // Client can get suggestions
  const capUrn = 'cap:in="media:document;ext=pdf";disbind;out="media:disbound-page;enc=utf8;list"';
  const suggestions = client.getSuggestionsForCap(capUrn);
  assert(suggestions.length === 1, 'Should get suggestions');
  assert(suggestions[0].cartridgeId === 'pdfcartridge', 'Should suggest correct cartridge');
  assert(suggestions[0].channel === 'release', 'Suggestion should preserve channel');

  // Server can search
  const searchResults = server.searchCartridges('pdf');
  assert(searchResults.length === 1, 'Server search should work');
  assert(searchResults[0].id === cartridge.id, 'Search and client should agree');
}

// ============================================================================
// Host-compatibility resolution (cartridge_repo.rs: TEST1849-TEST1853)
// ============================================================================

// Construct a cartridge whose versions/platform-builds are fully specified.
// `versions` is given newest-first as
// [version, [[platform, format, pkgName, fabricManifestVersion], ...]];
// `version` (the "latest" field) is set to the first entry. Mirrors the Rust
// test helper cartridge_with_versions.
function cartridgeWithVersions(id, versions) {
  const versionMap = {};
  const available = [];
  for (const [ver, builds] of versions) {
    available.push(ver);
    versionMap[ver] = {
      releaseDate: '2026-02-07',
      changelog: [],
      minAppVersion: '',
      builds: builds.map(([plat, fmt, name, manifest]) => ({
        platform: plat,
        fabricManifestVersion: manifest,
        ...(plat.startsWith('linux-') ? { glibc: '2.34' } : {}),
        packages: [{
          name,
          sha256: 'deadbeef',
          size: 4242,
          url: `https://cartridges.machinefabric.com/${name}`,
          format: fmt,
        }],
      })),
    };
  }
  const latest = versions.length > 0 ? versions[0][0] : '';
  return new CartridgeInfo({
    id,
    name: id,
    version: latest,
    description: '',
    author: '',
    teamId: 'TEAM123',
    signedAt: '2026-02-07T00:00:00Z',
    minAppVersion: '',
    pageUrl: '',
    categories: [],
    tags: [],
    cap_groups: [],
    versions: versionMap,
    availableVersions: available,
    channel: 'release',
    registryUrl: 'https://example.com/cartridges',
  });
}

// TEST1849: latest version has a host build → Compatible, resolving to the latest version and that platform's native-format package.
function test1849_resolveForHostCompatibleLatest() {
  const cartridge = cartridgeWithVersions('c', [
    ['1.2.0', [['darwin-arm64', 'pkg', 'c-1.2.0.pkg', 23], ['linux-x86_64', 'deb', 'c-1.2.0.deb', 23]]],
    ['1.1.0', [['darwin-arm64', 'pkg', 'c-1.1.0.pkg', 23]]],
  ]);

  const r = cartridge.resolveForHost('linux-x86_64', '2.41', 23);
  assertEqual(r.status, CompatStatus.COMPATIBLE, 'latest with host build is Compatible');
  assertEqual(r.resolvedVersion, '1.2.0', 'resolves to the latest version');
  assertEqual(primaryPackage(r.resolvedBuild).name, 'c-1.2.0.deb', 'resolves to native-format package');
  assertEqual(primaryPackage(r.resolvedBuild).format, 'deb', 'package format is deb');
  assert(r.reason === null, 'Compatible carries no reason');
  assertEqual(r.hostPlatform, 'linux-x86_64', 'host platform echoed back');
}

// TEST1850: the latest version lacks a host build but an older version has one → CompatibleOutdated, resolving to the older version with a reason naming both the latest and the resolved version.
function test1850_resolveForHostCompatibleOutdated() {
  const cartridge = cartridgeWithVersions('c', [
    ['1.3.0', [['darwin-arm64', 'pkg', 'c-1.3.0.pkg', 23]]],
    ['1.2.0', [['darwin-arm64', 'pkg', 'c-1.2.0.pkg', 23], ['linux-x86_64', 'deb', 'c-1.2.0.deb', 23]]],
    ['1.1.0', [['linux-x86_64', 'deb', 'c-1.1.0.deb', 23]]],
  ]);

  const r = cartridge.resolveForHost('linux-x86_64', '2.41', 23);
  assertEqual(r.status, CompatStatus.COMPATIBLE_OUTDATED, 'latest lacks host build → CompatibleOutdated');
  assertEqual(r.resolvedVersion, '1.2.0', 'newest-with-host-build is 1.2.0, not oldest 1.1.0');
  assertEqual(primaryPackage(r.resolvedBuild).name, 'c-1.2.0.deb', 'resolves to 1.2.0 deb package');
  assert(r.reason !== null, 'outdated carries a reason');
  assert(r.reason.includes('1.3.0'), `reason names the latest: ${r.reason}`);
  assert(r.reason.includes('1.2.0'), `reason names the resolved: ${r.reason}`);
}

// TEST1851: no version ships a host build → Incompatible, no resolved version/package, reason states the host platform.
function test1851_resolveForHostIncompatible() {
  const cartridge = cartridgeWithVersions('c', [
    ['1.2.0', [['darwin-arm64', 'pkg', 'c-1.2.0.pkg', 23]]],
    ['1.1.0', [['darwin-arm64', 'pkg', 'c-1.1.0.pkg', 23]]],
  ]);

  const r = cartridge.resolveForHost('windows-x86_64', '2.41', 23);
  assertEqual(r.status, CompatStatus.INCOMPATIBLE, 'no host build → Incompatible');
  assert(r.resolvedVersion === null, 'no resolved version when Incompatible');
  assert(r.resolvedBuild === null, 'no resolved build when Incompatible');
  assert(r.reason.includes('windows-x86_64'), `reason names the host platform: ${r.reason}`);
}

// TEST1852: a host build whose packages[] is empty ships no installer; resolution must SKIP it (not resolve to an un-downloadable version) and fall through to an older usable version.
function test1852_resolveForHostSkipsBuildWithNoInstaller() {
  const cartridge = cartridgeWithVersions('c', [
    ['2.0.0', [['linux-x86_64', 'deb', 'c-2.0.0.deb', 23]]],
    ['1.0.0', [['linux-x86_64', 'deb', 'c-1.0.0.deb', 23]]],
  ]);
  // Make 2.0.0's linux build ship nothing installable.
  const v2 = cartridge.versions['2.0.0'];
  v2.builds[0].packages = [];

  const r = cartridge.resolveForHost('linux-x86_64', '2.41', 23);
  // 2.0.0 is skipped (no installer); newest USABLE host build is 1.0.0.
  assertEqual(r.status, CompatStatus.COMPATIBLE_OUTDATED, '2.0.0 skipped → CompatibleOutdated to 1.0.0');
  assertEqual(r.resolvedVersion, '1.0.0', 'resolves to the older usable version');
  assertEqual(primaryPackage(r.resolvedBuild).name, 'c-1.0.0.deb', 'resolves to 1.0.0 deb package');
}

// TEST7406: a host installs only a build for its own fabric manifest: the newest version built for another manifest is passed over for an older one built for the host's, and a host at the newer manifest takes the newest. A host never installs what it would refuse to attach.
function test7406_resolveForHostPassesOverABuildForAnotherFabricManifest() {
  const cartridge = cartridgeWithVersions('pdfcartridge', [
    ['1.406.0', [['linux-x86_64', 'deb', 'pdfcartridge-1.406.0.deb', 23], ['darwin-arm64', 'pkg', 'pdfcartridge-1.406.0.pkg', 23]]],
    ['1.405.1007', [['linux-x86_64', 'deb', 'pdfcartridge-1.405.1007.deb', 21], ['darwin-arm64', 'pkg', 'pdfcartridge-1.405.1007.pkg', 21]]],
  ]);

  const oldHost = cartridge.resolveForHost('linux-x86_64', '2.41', 21);
  assertEqual(oldHost.status, CompatStatus.COMPATIBLE_OUTDATED, 'a host at 21 is outdated');
  assertEqual(oldHost.resolvedVersion, '1.405.1007', 'a host at 21 takes 1.405.1007');
  assertEqual(oldHost.resolvedBuild.fabricManifestVersion, 21, 'the resolved build records manifest 21');
  assertEqual(primaryPackage(oldHost.resolvedBuild).name, 'pdfcartridge-1.405.1007.deb', 'its deb is installed');
  assertEqual(oldHost.reason, 'pdfcartridge 1.405.1007, not the newest: 1.406.0 is for fabric manifest 23, and this host has 21', 'the reason names the manifest');

  const newHost = cartridge.resolveForHost('linux-x86_64', '2.41', 23);
  assertEqual(newHost.status, CompatStatus.COMPATIBLE, 'a host at 23 is current');
  assertEqual(newHost.resolvedVersion, '1.406.0', 'a host at 23 takes 1.406.0');
  assertEqual(newHost.resolvedBuild.fabricManifestVersion, 23, 'the resolved build records manifest 23');
}

// TEST7407: when the platform's builds are all for other fabric manifests, nothing is installed and the reason names the host's manifest and the ones there are, each once, in the order the versions list them; a platform with no build says so.
function test7407_resolveForHostInstallsNothingBuiltForAnotherManifest() {
  const cartridge = cartridgeWithVersions('pdfcartridge', [
    ['1.406.0', [['linux-x86_64', 'deb', 'pdfcartridge-1.406.0.deb', 23]]],
    ['1.405.1007', [['linux-x86_64', 'deb', 'pdfcartridge-1.405.1007.deb', 21]]],
    ['1.404.1005', [['linux-x86_64', 'deb', 'pdfcartridge-1.404.1005.deb', 21]]],
  ]);

  const r = cartridge.resolveForHost('linux-x86_64', '2.41', 22);
  assertEqual(r.status, CompatStatus.INCOMPATIBLE, 'a host at 22 installs nothing');
  assert(r.resolvedVersion === null && r.resolvedBuild === null, 'nothing is resolved');
  assertEqual(r.reason, 'no version of pdfcartridge runs here: its builds for linux-x86_64 are for fabric manifest 23, 21, and this host has 22', 'the reason names the manifests there are');

  const none = cartridge.resolveForHost('windows-x86_64', '2.41', 23);
  assertEqual(none.status, CompatStatus.INCOMPATIBLE, 'a platform with no build installs nothing');
  assertEqual(none.reason, 'no version of pdfcartridge has a build for windows-x86_64 that this host installs', 'the reason says the platform has no build');
}

// TEST7461: a host installs only a build its system has the glibc for. The newest version that needs a newer one is passed over for an older one that runs, naming both, what the newest needs and what the system has; when none runs, nothing is installed and the reason names the least any version needs; a system with the newest's glibc takes the newest.
function test7461_resolveForHostInstallsWhatTheSystemsGlibcRuns() {
  const cartridge = cartridgeWithVersions('pdfcartridge', [
    ['1.409.1021', [['linux-x86_64', 'deb', 'pdfcartridge-1.409.1021.deb', 23]]],
    ['1.405.1007', [['linux-x86_64', 'deb', 'pdfcartridge-1.405.1007.deb', 23]]],
    ['1.404.1005', [['linux-x86_64', 'deb', 'pdfcartridge-1.404.1005.deb', 23]]],
  ]);
  for (const [version, glibc] of [['1.409.1021', '2.43'], ['1.405.1007', '2.35'], ['1.404.1005', '2.36']]) {
    cartridge.versions[version].builds[0].glibc = glibc;
  }

  const newest = cartridge.resolveForHost('linux-x86_64', '2.43', 23);
  assertEqual(newest.status, CompatStatus.COMPATIBLE, 'a system with 2.43 is current');
  assertEqual(newest.resolvedVersion, '1.409.1021', 'it takes the newest');
  assert(newest.reason === null && newest.newest === null, 'nothing is passed over');

  // 2.35 runs a build that needs 2.35.
  for (const has of ['2.41', '2.35']) {
    const older = cartridge.resolveForHost('linux-x86_64', has, 23);
    assertEqual(older.status, CompatStatus.COMPATIBLE_OUTDATED, `a system with ${has} is outdated`);
    assertEqual(older.resolvedVersion, '1.405.1007', 'it takes the older version');
    assertEqual(primaryPackage(older.resolvedBuild).name, 'pdfcartridge-1.405.1007.deb', 'its deb is installed');
    const reason = `1.409.1021 needs glibc 2.43 or later, and this system has ${has}`;
    assertEqual(older.reason, `pdfcartridge 1.405.1007, not the newest: ${reason}`, 'the reason names both versions');
    assertEqual(older.newest.version, '1.409.1021', 'the newest is named');
    assertEqual(older.newest.reason, reason, 'and why it is passed over');
  }

  // 2.9 is older than 2.35: releases are numbers, not text.
  for (const has of ['2.31', '2.9']) {
    const none = cartridge.resolveForHost('linux-x86_64', has, 23);
    assertEqual(none.status, CompatStatus.INCOMPATIBLE, `nothing runs on ${has}`);
    assert(none.resolvedVersion === null && none.resolvedBuild === null && none.newest === null, 'nothing is resolved');
    assertEqual(none.reason, `no version of pdfcartridge runs here: the least any needs is glibc 2.35, and this system has ${has}`, 'the reason names the least');
  }

  // Whether a build runs on a Linux system whose glibc is not known is never guessed.
  assertThrowsMessage(
    () => cartridge.resolveForHost('linux-x86_64', null, 23),
    'resolveForHost: a Linux host names its glibc: whether a build runs on it is never guessed',
    'a Linux host with no glibc is refused'
  );
}

// TEST7462: every Linux build declares the newest glibc it asks for, and no other build does: either is refused, naming the cartridge, the version, the build and its platform, and so is one that is no release.
function test7462_aLinuxBuildDeclaresItsGlibcAndNoOtherDoes() {
  const packages = [{ name: 'c', url: 'https://x/c', sha256: 'aa', size: 1, format: 'deb' }];
  const server = new CartridgeRepoServer(sampleRegistry);
  const refusal = (platform, glibc) => {
    try {
      server.validateVersionData('release', 'pdfcartridge', '1.2.3', versionWithBuild({ platform, fabricManifestVersion: 23, packages, ...glibc }));
      return null;
    } catch (error) {
      return error.message;
    }
  };
  const where = 'Cartridge pdfcartridge (release) v1.2.3: build[0]';
  assertEqual(refusal('linux-x86_64', { glibc: '2.34' }), null, 'a Linux build that says it');
  assertEqual(refusal('darwin-arm64', {}), null, 'a build for another system');
  assert(refusal('linux-x86_64', {}).startsWith(`${where} (linux-x86_64) declares no \`glibc\``), 'a Linux build that does not');
  assert(refusal('windows-x86_64', { glibc: '2.34' }).startsWith(`${where} (windows-x86_64) declares \`glibc\` 2.34`), 'another build that does');
  for (const wrong of ['2', '2.x', '', '2.34-1', 'GLIBC_2.34', 2.34, null]) {
    assert((refusal('linux-x86_64', { glibc: wrong }) || '').includes('is not a glibc release'), `${wrong} is no release`);
  }
}

// TEST7408: a build that records no fabric manifest, or manifest 0, is refused, naming the cartridge, the version, the build and its platform.
function test7408_aBuildWithoutAFabricManifestIsRefused() {
  const packages = [{ name: 'c-1.2.3.deb', url: 'https://x/c-1.2.3.deb', sha256: 'aa', size: 1, format: 'deb' }];
  const server = new CartridgeRepoServer(sampleRegistry);
  assertThrowsMessage(
    () => server.validateVersionData('release', 'pdfcartridge', '1.2.3', versionWithBuild({ platform: 'linux-x86_64', packages })),
    'Cartridge pdfcartridge (release) v1.2.3: build[0] (linux-x86_64) declares no `fabricManifestVersion`',
    'a build without a fabric manifest is refused by name'
  );
  assertThrowsMessage(
    () => server.validateVersionData('release', 'pdfcartridge', '1.2.3', versionWithBuild({ platform: 'linux-x86_64', fabricManifestVersion: 0, packages })),
    'Cartridge pdfcartridge (release) v1.2.3: build[0] (linux-x86_64) records fabric manifest 0, which names no manifest; a build is built against manifest 1 or later',
    'a build at manifest 0 is refused by name'
  );
  server.validateVersionData('release', 'pdfcartridge', '1.2.3', versionWithBuild({ platform: 'linux-x86_64', fabricManifestVersion: 23, glibc: '2.34', packages }));
}

// The data of version 1.2.3 of a cartridge with one build, `build`.
function versionWithBuild(build) {
  return { releaseDate: '2026-01-01', changelog: [], minAppVersion: '', builds: [build] };
}

// TEST7400: a build that declares no `packages[]` is refused, naming the cartridge, version, build and platform, whatever singular `package` it carries: nothing is installed from `package`.
function test7400_buildWithoutPackagesIsRefusedWhateverPackageItCarries() {
  const build = {
    platform: 'linux-x86_64',
    fabricManifestVersion: 23, glibc: '2.34',
    package: { name: 'c-1.2.3.deb', url: 'https://x/c-1.2.3.deb', sha256: 'aa', size: 1 },
  };
  assert(primaryPackage(build) === null, 'the singular package is read by no one');
  const server = new CartridgeRepoServer(sampleRegistry);
  assertThrowsMessage(
    () => server.validateVersionData('release', 'pdfcartridge', '1.2.3', versionWithBuild(build)),
    'Cartridge pdfcartridge (release) v1.2.3: build[0] (linux-x86_64) declares no `packages`',
    'a build without packages[] is refused by name'
  );
}

// TEST7401: a build whose `packages[]` is empty is refused, naming the cartridge, version, build and platform, whatever singular `package` it carries.
function test7401_buildWithEmptyPackagesIsRefused() {
  const build = {
    platform: 'darwin-arm64',
    fabricManifestVersion: 23,
    packages: [],
    package: { name: 'c-1.2.3.pkg', url: 'https://x/c-1.2.3.pkg', sha256: 'aa', size: 1 },
  };
  assert(primaryPackage(build) === null, 'the singular package is read by no one');
  const server = new CartridgeRepoServer(sampleRegistry);
  assertThrowsMessage(
    () => server.validateVersionData('release', 'pdfcartridge', '1.2.3', versionWithBuild(build)),
    'Cartridge pdfcartridge (release) v1.2.3: build[0] (darwin-arm64) ships no packages',
    'a build with an empty packages[] is refused by name'
  );
}

// TEST7402: a build carrying both `packages[]` and the singular `package` is installed from `packages[]`, the host's native format first; the singular `package` is not read.
function test7402_buildWithPackagesAndPackageUsesPackages() {
  const build = {
    platform: 'linux-x86_64',
    fabricManifestVersion: 23, glibc: '2.34',
    package: { name: 'legacy.deb', url: 'https://x/legacy.deb', sha256: 'dead', size: 1 },
    packages: [
      { name: 'c.rpm', url: 'https://x/c.rpm', sha256: 'a', size: 2, format: 'rpm' },
      { name: 'c.deb', url: 'https://x/c.deb', sha256: 'b', size: 3, format: 'deb' },
    ],
  };
  const server = new CartridgeRepoServer(sampleRegistry);
  server.validateVersionData('release', 'pdfcartridge', '1.2.3', versionWithBuild(build));
  assertEqual(primaryPackage(build).name, 'c.deb', 'linux takes the deb from packages[]');
}

// TEST7403: a package that declares no `format` is refused, naming the cartridge, version, build, platform and package, rather than read as a format that is empty.
function test7403_packageWithoutFormatIsRefused() {
  const build = {
    platform: 'linux-x86_64',
    fabricManifestVersion: 23, glibc: '2.34',
    packages: [{ name: 'c.deb', url: 'https://x/c.deb', sha256: 'a', size: 1 }],
  };
  const server = new CartridgeRepoServer(sampleRegistry);
  assertThrowsMessage(
    () => server.validateVersionData('release', 'pdfcartridge', '1.2.3', versionWithBuild(build)),
    'Cartridge pdfcartridge (release) v1.2.3: build[0] (linux-x86_64) package[0] declares no `format`',
    'a package without a format is refused by name'
  );
}

// TEST1853: host_platform() returns a normalized {os}-{arch} string with arch aarch64 mapped to arm64 — the exact form the registry uses.
function test1853_hostPlatformNormalizedForm() {
  const p = hostPlatform();
  const dash = p.indexOf('-');
  assert(dash > 0, `host_platform must be os-arch, got ${p}`);
  const os = p.slice(0, dash);
  const arch = p.slice(dash + 1);
  assert((os === 'darwin' || os === 'linux' || os === 'windows') || os.length > 0, `os segment present: ${os}`);
  // The registry never uses the raw "aarch64"; it must be normalized.
  assert(arch !== 'aarch64', 'arch must be normalized to arm64');
}

// ============================================================================
// Build-env registry identity (manifest.rs: TEST1872-TEST1874)
// ============================================================================

// TEST1872: a non-empty MFR_CARTRIDGE_REGISTRY_URL passes through verbatim —
// a published build reports exactly the URL it was compiled with.
function test1872_registryUrlFromBuildEnvPassesThroughNonempty() {
  const url = 'https://cartridges.machinefabric.com/manifest';
  assertEqual(registryUrlFromBuildEnv(url), url, 'non-empty URL passes through verbatim');
}

// TEST1873: an unset env (null/undefined) yields null — a dev build has no
// baked registry and loads only `dev/` cartridges.
function test1873_registryUrlFromBuildEnvNoneForDev() {
  assert(registryUrlFromBuildEnv(null) === null, 'null env → null (dev build)');
  assert(registryUrlFromBuildEnv(undefined) === null, 'absent env → null (dev build)');
}

// TEST1874: an exported-but-empty env (`Some("")`) is neither a dev build nor a valid identity and MUST fail hard at compile time, so the build can never silently hash the empty string into a fake registry slug. We assert the panic rather than letting a bogus empty primary registry ship.
function test1874_registryUrlFromBuildEnvRejectsEmptyString() {
  let threw = false;
  try {
    registryUrlFromBuildEnv('');
  } catch (e) {
    threw = true;
    assert(e.message.includes('MFR_CARTRIDGE_REGISTRY_URL must be unset'), `panic message names the variable: ${e.message}`);
  }
  assert(threw, 'empty string must fail hard');
}

// ============================================================================
// Cartridge discovery (cartridge_discovery.rs: TEST1875-TEST1878)
// ============================================================================

// Lay down `{root}/{slug}/{channel}/{name}/{version}/`. When `cartridgeJson`
// is provided, also write it plus an executable `entry` binary so readFromDir
// accepts the directory and discovery reaches its own identity checks. Mirrors
// the Rust test helper install_fixture.
function discoveryInstallFixture(root, slug, channelFolder, name, version, cartridgeJson, entry) {
  // {slug}/v1/{channel}/{name}/{version} — the version level pins to the host
  // registry version (the tests construct identities at cartridgeRegistryVersion 1).
  const dir = path.join(root, slug, 'v1', channelFolder, name, version);
  fs.mkdirSync(dir, { recursive: true });
  if (cartridgeJson !== null && cartridgeJson !== undefined) {
    fs.writeFileSync(path.join(dir, 'cartridge.json'), cartridgeJson);
    const entryPath = path.join(dir, entry);
    fs.writeFileSync(entryPath, '#!/bin/sh\nexit 0\n');
    fs.chmodSync(entryPath, 0o755);
  }
}

function discoveryDevCartridgeJson(channel, fabricManifestVersion) {
  return JSON.stringify({
    name: 'cart', version: '1.0.0', channel, registry_url: null, entry: 'cart',
    installed_at: '2024-01-01T00:00:00Z', fabric_manifest_version: fabricManifestVersion,
  });
}

function discoveryRegistryCartridgeJson(url, channel, fmv) {
  return JSON.stringify({
    name: 'cart', version: '1.0.0', channel, registry_url: url, entry: 'cart',
    installed_at: '2024-01-01T00:00:00Z', fabric_manifest_version: fmv,
  });
}

const CARTRIDGES_ANCHOR = 'https://registry.example/cartridges';
const CARTRIDGES_SLUG = 'example-cartridges';

/** A prod cartridges charter's JSON. */
function cartridgesCharterJSON(anchor = CARTRIDGES_ANCHOR, slug = CARTRIDGES_SLUG) {
  return {
    format: 'machinefabric-registry-charter/1', anchor, kind: 'cartridges', slug, environment: 'prod',
    locations: { manifest: `${anchor}/v{registry_version}/manifest` },
    fabric: 'https://registry.example/fabric', issued_at: 1792800000, not_after: null,
  };
}

/** A prod fabric charter's JSON, at `anchor`. */
function fabricCharterJSON(anchor, slug = 'test-fabric') {
  return {
    format: 'machinefabric-registry-charter/1', anchor, kind: 'fabric', slug, environment: 'prod',
    locations: {
      manifest: `${anchor}/manifest/{manifest_version}.json`,
      latest: `${anchor}/manifest/latest.json`,
      definition: `${anchor}/{kind}/{urn_hash}/{version}.json`,
    },
    issued_at: 1792800000, not_after: null,
  };
}

/**
 * Store `charter` in `{root}/{folder}`, as an installer does. The signature
 * is opaque here: this mirror carries it and never reads it.
 */
function discoveryStoreCharter(root, folder, charter = cartridgesCharterJSON()) {
  const dir = path.join(root, folder);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, CHARTER_FILE), JSON.stringify(charter));
  fs.writeFileSync(path.join(dir, CHARTER_SIG_FILE), 'sig');
}

function discoveryMakeTempRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'capdag-disc-'));
}

function discoveryRemoveRoot(root) {
  try { fs.rmSync(root, { recursive: true, force: true }); } catch (_e) { /* best effort */ }
}

function discoveryExpectIncompatible(out, kind) {
  assertEqual(out.length, 1, 'expected exactly one discovered entry');
  assertEqual(out[0].kind, 'incompatible', 'entry must be incompatible');
  assertEqual(out[0].error.kind, kind, `wrong attachment-error kind: ${out[0].error.message}`);
}

// TEST1875: scan-all — a chartered registry folder AND the dev slot present on
// disk are BOTH scanned, regardless of the host's own baked registry. Both fixtures
// lack a real bifaci binary, so both end at HandshakeFailed — proving discovery
// REACHED them (was not filtered out by a registry pin). A registry-pin
// rejection would instead surface Misplaced and never probe.
async function test1875_scanAllReachesBothDevAndRegistrySlugs() {
  const root = discoveryMakeTempRoot();
  try {
    discoveryStoreCharter(root, CARTRIDGES_SLUG);
    const url = CARTRIDGES_ANCHOR;
    const rslug = CARTRIDGES_SLUG;
    // Host baked for a DIFFERENT registry than the on-disk registry cartridge.
    const host = new DiscoveryIdentity({ channel: 'nightly', registryUrl: 'https://other.example.com/cartridges', fabricManifestVersion: 1, cartridgeRegistryVersion: 1 });
    discoveryInstallFixture(root, 'dev', 'nightly', 'devcart', '1.0.0', discoveryDevCartridgeJson('nightly', 1), 'cart');
    discoveryInstallFixture(root, rslug, 'nightly', 'regcart', '1.0.0', discoveryRegistryCartridgeJson(url, 'nightly', 1), 'cart');
    const out = await discoverCartridges(root, host);
    assertEqual(out.length, 2, `both slugs must be scanned, got ${out.length}`);
    for (const c of out) {
      assertEqual(c.kind, 'incompatible', 'both reach the probe stage');
      assertEqual(c.error.kind, CartridgeAttachmentErrorKind.HANDSHAKE_FAILED,
        `both reached the probe (not registry-pin-rejected): ${c.error.message}`);
    }
  } finally {
    discoveryRemoveRoot(root);
  }
}

// TEST1876: only the host's channel subtree is scanned. A cartridge under a
// slug's `release/` folder is invisible to a nightly host even though the slug
// folder is present (its `nightly/` subtree is absent).
async function test1876_otherChannelSubtreeIsSkipped() {
  const root = discoveryMakeTempRoot();
  try {
    discoveryStoreCharter(root, CARTRIDGES_SLUG);
    const url = CARTRIDGES_ANCHOR;
    const rslug = CARTRIDGES_SLUG;
    discoveryInstallFixture(root, rslug, 'release', 'regcart', '1.0.0', discoveryRegistryCartridgeJson(url, 'release', 1), 'cart');
    const out = await discoverCartridges(root, new DiscoveryIdentity({ channel: 'nightly', registryUrl: null, fabricManifestVersion: 1, cartridgeRegistryVersion: 1 }));
    assertEqual(out.length, 0, 'a release-only slug must be invisible to a nightly host');
  } finally {
    discoveryRemoveRoot(root);
  }
}

// TEST1877: a registry cartridge hand-copied into the folder of ANOTHER
// registry fails the charter rule (Misplaced) — scan-all does not mean
// "accept anywhere"; placement must still be self-consistent.
async function test1877_registryCartridgeUnderWrongSlugIsBadInstall() {
  const root = discoveryMakeTempRoot();
  try {
    discoveryStoreCharter(root, CARTRIDGES_SLUG);
    const json = discoveryRegistryCartridgeJson('https://somewhere-else.example/cartridges', 'nightly', 1);
    discoveryInstallFixture(root, CARTRIDGES_SLUG, 'nightly', 'cart', '1.0.0', json, 'cart');
    const out = await discoverCartridges(root, new DiscoveryIdentity({ channel: 'nightly', registryUrl: null, fabricManifestVersion: 1, cartridgeRegistryVersion: 1 }));
    discoveryExpectIncompatible(out, CartridgeAttachmentErrorKind.MISPLACED);
  } finally {
    discoveryRemoveRoot(root);
  }
}

// TEST12923: a registry folder is what its stored charter proves, never what
// its name says. The same cartridge, recording the same anchor, is misplaced
// in a folder with no charter and in a folder whose charter is stored under
// another name; it reaches its probe only in the folder its charter names.
async function test12923_aRegistryFolderIsProvenByItsCharterNotItsName() {
  const nightly = new DiscoveryIdentity({ channel: 'nightly', registryUrl: null, fabricManifestVersion: 1, cartridgeRegistryVersion: 1 });
  const json = discoveryRegistryCartridgeJson(CARTRIDGES_ANCHOR, 'nightly', 1);
  const roots = [discoveryMakeTempRoot(), discoveryMakeTempRoot(), discoveryMakeTempRoot()];
  try {
    const [unchartered, renamed, placed] = roots;
    // A folder named for the registry, holding no charter.
    discoveryInstallFixture(unchartered, CARTRIDGES_SLUG, 'nightly', 'cart', '1.0.0', json, 'cart');
    const bare = await discoverCartridges(unchartered, nightly);
    discoveryExpectIncompatible(bare, CartridgeAttachmentErrorKind.MISPLACED);
    assert(bare[0].error.message.includes('no charter that reads'), bare[0].error.message);
    // The registry's charter, stored in a folder of another name.
    discoveryStoreCharter(renamed, 'cartridges.example.com');
    discoveryInstallFixture(renamed, 'cartridges.example.com', 'nightly', 'cart', '1.0.0', json, 'cart');
    discoveryExpectIncompatible(await discoverCartridges(renamed, nightly), CartridgeAttachmentErrorKind.MISPLACED);
    // Its charter, in the folder the charter names: placement holds, and
    // discovery goes on to probe the (fake) binary.
    discoveryStoreCharter(placed, CARTRIDGES_SLUG);
    discoveryInstallFixture(placed, CARTRIDGES_SLUG, 'nightly', 'cart', '1.0.0', json, 'cart');
    discoveryExpectIncompatible(await discoverCartridges(placed, nightly), CartridgeAttachmentErrorKind.HANDSHAKE_FAILED);
  } finally {
    roots.forEach(discoveryRemoveRoot);
  }
}

// ============================================================================
// A probed cartridge's stderr (cartridge_discovery.rs)
// ============================================================================

// TEST8078: a probed cartridge is started at a level, never writes on this
// process's stderr, and a probe that fails quotes what it wrote there.
async function test8078_aFailedProbeQuotesTheCartridgesStderr() {
  const dir = discoveryMakeTempRoot();
  try {
    const entry = path.join(dir, 'cart');
    fs.writeFileSync(entry, [
      '#!/bin/sh',
      `echo "started at $${CARTRIDGE_LOG_LEVEL_ENV}" >&2`,
      'echo "a raw line" >&2',
      'exit 3',
      '',
    ].join('\n'));
    fs.chmodSync(entry, 0o755);
    let failure = null;
    try {
      await probeCartridgeCapGroups(entry);
    } catch (e) {
      failure = e;
    }
    assert(failure !== null, 'a cartridge that exits before HELLO fails its probe');
    assert(failure.message.includes('HELLO failed'), failure.message);
    assert(failure.message.includes('started at warn'), failure.message);
    assert(failure.message.includes('a raw line'), failure.message);
  } finally {
    discoveryRemoveRoot(dir);
  }
}

// ============================================================================
// Registry charters (charter_tests.rs, structural half: TEST12912-12913,
// TEST12919-12922). The signature half has no counterpart here: this mirror
// verifies no chain.
// ============================================================================

/**
 * A fetch answering `served` by URL, its cache-bust query aside; anything else
 * is 404. Every URL asked for is recorded in `asked`.
 */
function servingFetch(served, asked = []) {
  return async (url) => {
    const bare = url.split('?')[0];
    asked.push(bare);
    if (!(bare in served)) return { status: 404, ok: false, json: async () => ({}) };
    return { status: 200, ok: true, json: async () => JSON.parse(JSON.stringify(served[bare])) };
  };
}

async function refusedCharter(promise, kind, what) {
  try {
    await promise;
  } catch (error) {
    assert(error instanceof CharterError, `${what}: ${error.stack}`);
    assertEqual(error.kind, kind, `${what}: ${error.message}`);
    return;
  }
  throw new Error(`Assertion failed: ${what}: expected a refusal`);
}

// TEST12912: a valid charter served under another anchor is refused — a
// registry cannot borrow another's charter. Nothing at an anchor's
// charter.json makes it no registry at all.
async function test12912_aCharterForAnotherAnchorIsRefused() {
  const anchor = 'https://served.example/fabric';
  const own = servingFetch({ [`${anchor}/charter.json`]: fabricCharterJSON(anchor) });
  assertEqual((await fetchCharter(anchor, RegistryKind.FABRIC, own)).anchor, anchor, 'its own charter reads');
  await refusedCharter(fetchCharter('https://served.example/nowhere', RegistryKind.FABRIC, own), CharterErrorKind.UNCHARTERED, 'no charter');
  const borrowed = servingFetch({ [`${anchor}/charter.json`]: fabricCharterJSON('https://registry.example/fabric') });
  await refusedCharter(fetchCharter(anchor, RegistryKind.FABRIC, borrowed), CharterErrorKind.REFUSED, "another registry's charter");
}

// TEST12913: a charter of one kind does not stand for another kind — fetched,
// or stored in a registry's folder.
async function test12913_aCharterOfAnotherKindIsRefused() {
  const anchor = 'https://served.example/fabric';
  const served = servingFetch({ [`${anchor}/charter.json`]: fabricCharterJSON(anchor) });
  await refusedCharter(fetchCharter(anchor, RegistryKind.CARTRIDGES, served), CharterErrorKind.REFUSED, 'a fabric for cartridges');
  const root = discoveryMakeTempRoot();
  try {
    discoveryStoreCharter(root, 'test-fabric', fabricCharterJSON('https://registry.example/fabric'));
    assertThrowsMessage(() => readStoredCharter(path.join(root, 'test-fabric'), RegistryKind.CARTRIDGES),
      'not a cartridges one', "a fabric's charter does not open a cartridges folder");
    assertEqual(readStoredCharter(path.join(root, 'test-fabric'), RegistryKind.FABRIC).slug, 'test-fabric', 'it opens a fabric one');
  } finally {
    discoveryRemoveRoot(root);
  }
}

// TEST12919: a location is filled with exactly the placeholders it takes —
// one missing, or one it does not take, is refused rather than guessed.
function test12919_aLocationTakesExactlyItsPlaceholders() {
  const fabric = Charter.parse(fabricCharterJSON('https://registry.example/fabric'));
  assertEqual(fabric.location('definition', { kind: 'caps', urn_hash: 'ab12', version: 3 }),
    'https://registry.example/fabric/caps/ab12/3.json', 'filled');
  assertThrowsMessage(() => fabric.location('definition', { kind: 'caps', urn_hash: 'ab12' }), "needs 'version'", 'a placeholder left unfilled');
  assertThrowsMessage(() => fabric.location('latest', { version: 3 }), "does not take 'version'", 'a placeholder it does not take');
  assertThrowsMessage(() => fabric.location('schema', {}), "no location 'schema'", 'a fabric charter has no schema location');
}

// TEST12920: the shape every charter must have. Each case is a charter that
// reads with one thing wrong; the unchanged charter passes, so each refusal is
// about the one change.
function test12920_aCharterOutOfShapeIsMalformed() {
  Charter.parse(cartridgesCharterJSON());
  Charter.parse({ ...cartridgesCharterJSON('https://lab.example/exp/t1/cartridges', 'lab-t1-cartridges'),
    environment: 'lab', experiment: 't1', not_after: 1800576000 });
  const refused = (why, change) => {
    const json = cartridgesCharterJSON();
    change(json);
    let error = null;
    try { Charter.parse(json); } catch (e) { error = e; }
    assert(error instanceof CharterError && error.kind === CharterErrorKind.MALFORMED, `${why} was accepted: ${error}`);
  };
  refused('an http anchor', j => { j.anchor = 'http://registry.example/cartridges'; });
  refused('an anchor ending in /', j => { j.anchor += '/'; });
  refused('the reserved dev slug', j => { j.slug = DEV_SLUG; });
  refused('a slug outside [a-z0-9.-]', j => { j.slug = 'Has_Upper'; });
  refused('no manifest location', j => { j.locations = {}; });
  refused('a manifest location without {registry_version}', j => { j.locations.manifest = 'https://r.example/manifest'; });
  refused('a placeholder the location does not take', j => { j.locations.manifest = 'https://r.example/v{registry_version}/{app_id}'; });
  refused('a location of another kind', j => { j.locations.latest = 'https://r.example/latest'; });
  refused('a cartridges registry with no fabric', j => { delete j.fabric; });
  refused('an experiment that is not an id', j => { j.experiment = 'Not An Id'; });
  refused('a not_after that is not after issue', j => { j.not_after = j.issued_at; });
  refused('a field no charter has', j => { j.surprise = 1; });
  refused('a document of another format', j => { j.format = 'machinefabric-manifest-sig/1'; });
}

// TEST12921: a stored charter proves its folder only under its own slug: a
// folder renamed after install is refused, though the charter reads.
function test12921_aStoredCharterHoldsItsFolderToItsSlug() {
  const root = discoveryMakeTempRoot();
  try {
    discoveryStoreCharter(root, CARTRIDGES_SLUG);
    assertEqual(readStoredCharter(path.join(root, CARTRIDGES_SLUG), RegistryKind.CARTRIDGES).anchor, CARTRIDGES_ANCHOR, 'reads offline');
    fs.renameSync(path.join(root, CARTRIDGES_SLUG), path.join(root, 'cartridges.machinefabric.com'));
    assertThrowsMessage(() => readStoredCharter(path.join(root, 'cartridges.machinefabric.com'), RegistryKind.CARTRIDGES),
      "stored in a folder named 'cartridges.machinefabric.com'", 'a renamed folder');
  } finally {
    discoveryRemoveRoot(root);
  }
}

// TEST12922: a registry folder is opened through its charter, and found by its
// anchor — never by its name. `dev` is the one folder with no charter.
function test12922_registryFoldersAreFoundByTheirCharters() {
  const root = discoveryMakeTempRoot();
  try {
    discoveryStoreCharter(root, CARTRIDGES_SLUG);
    discoveryStoreCharter(root, 'lab-t1-cartridges', { ...cartridgesCharterJSON('https://lab.example/exp/t1/cartridges', 'lab-t1-cartridges'),
      environment: 'lab', experiment: 't1', not_after: 1800576000 });
    fs.mkdirSync(path.join(root, DEV_SLUG));
    // A folder named like the anchor's host holds no charter, and is not it.
    fs.mkdirSync(path.join(root, 'registry.example'));
    const found = storedCharterFor(root, CARTRIDGES_ANCHOR, RegistryKind.CARTRIDGES);
    assertEqual(found.folder, path.join(root, CARTRIDGES_SLUG), 'found by its anchor');
    assertEqual(found.charter.slug, CARTRIDGES_SLUG, 'its charter');
    assertEqual(storedCharterFor(root, 'https://registry.example/elsewhere', RegistryKind.CARTRIDGES), null, 'an unknown anchor finds nothing');
    const dev = RegistryFolder.open(path.join(root, DEV_SLUG));
    assertEqual(dev.slug, DEV_SLUG, 'dev');
    assertEqual(dev.anchor, null, 'dev has no anchor');
    assertEqual(RegistryFolder.open(path.join(root, CARTRIDGES_SLUG)).anchor, CARTRIDGES_ANCHOR, 'a registry folder');
    let error = null;
    try { RegistryFolder.open(path.join(root, 'registry.example')); } catch (e) { error = e; }
    assert(error instanceof CharterError, 'a folder with no charter is no registry\'s');
  } finally {
    discoveryRemoveRoot(root);
  }
}

// TEST13005: a cartridge registry is read through its charter. The manifest is
// fetched from the location the charter names, and the charter is kept by
// anchor. An anchor with no charter is no registry; a manifest that names
// another registry, or another fabric than its charter, is refused — nothing
// of it is ingested.
async function test13005_aCartridgeRegistryIsReadThroughItsCharter() {
  const anchor = 'https://served.example/cartridges';
  const charter = { ...cartridgesCharterJSON(anchor), locations: { manifest: `${anchor}/catalogue/r{registry_version}.json` } };
  const manifest = (edit = () => {}) => {
    const m = {
      schemaVersion: '10.0', registryVersion: 6, lastUpdated: '2026-10-24', registryUrl: anchor,
      fabricRegistryUrl: 'https://registry.example/fabric',
      channels: { release: { cartridges: {} }, nightly: { cartridges: {} } },
    };
    edit(m);
    return m;
  };
  const serving = (m, asked) => servingFetch({ [`${anchor}/charter.json`]: charter, [`${anchor}/catalogue/r6.json`]: m }, asked);
  const asked = [];
  const client = new CartridgeRepoClient(3600, { fetch: serving(manifest(), asked) });
  assertEqual((await client.fetchRegistry(anchor)).length, 0, 'an empty registry');
  assertEqual(asked.join(' '), `${anchor}/charter.json ${anchor}/catalogue/r6.json`,
    'the charter first, then the manifest where the charter says it is');
  assertEqual(client.charter(anchor).slug, CARTRIDGES_SLUG, 'the charter is kept by anchor');
  await refusedCharter(new CartridgeRepoClient(3600, { fetch: serving(manifest()) }).fetchRegistry('https://served.example/elsewhere'),
    CharterErrorKind.UNCHARTERED, 'an anchor with no charter');
  for (const [what, edit] of [
    ["another registry's anchor", m => { m.registryUrl = `${anchor}-other`; }],
    ['another fabric', m => { m.fabricRegistryUrl = 'https://fabric.other'; }],
  ]) {
    let error = null;
    try { await new CartridgeRepoClient(3600, { fetch: serving(manifest(edit)) }).fetchRegistry(anchor); } catch (e) { error = e; }
    assert(error !== null && !(error instanceof CharterError), `${what} is refused: ${error}`);
  }
}

// A registry at https://served.example/cartridges whose charter is served
// and whose manifest answers with `manifest`: { status, body } where body is
// the text served.
function registryAnswering(manifest) {
  const anchor = 'https://served.example/cartridges';
  const manifestUrl = `${anchor}/v6/manifest`;
  const charter = cartridgesCharterJSON(anchor);
  const fetch = async (url) => {
    const bare = url.split('?')[0];
    if (bare === `${anchor}/charter.json`) {
      return { status: 200, ok: true, json: async () => JSON.parse(JSON.stringify(charter)) };
    }
    if (bare === manifestUrl) {
      const { status, body } = manifest(anchor);
      return { status, ok: status >= 200 && status < 300, json: async () => JSON.parse(body) };
    }
    return { status: 404, ok: false, json: async () => ({}) };
  };
  return { anchor, manifestUrl, client: new CartridgeRepoClient(3600, { fetch }) };
}

function emptyManifestOf(anchor) {
  return {
    schemaVersion: '10.0', registryVersion: 6, lastUpdated: '2026-10-24', registryUrl: anchor,
    fabricRegistryUrl: 'https://registry.example/fabric',
    channels: { release: { cartridges: {} }, nightly: { cartridges: {} } },
  };
}

// TEST23642: a registry whose manifest is missing (404) is an error naming
// the manifest's URL and the status — never a registry with no cartridges,
// which would tell a user that nothing provides caps the registry does.
async function test23642_aMissingManifestIsAnErrorNamingItsUrl() {
  const { anchor, manifestUrl, client } = registryAnswering(() => ({ status: 404, body: 'not found' }));
  const error = await rejection(client.fetchRegistry(anchor), 'a missing manifest is not an empty registry');
  assert(error.includes(manifestUrl) && error.includes('HTTP 404'), error);
  const synced = await rejection(client.syncRepos([anchor]), 'the sync fails');
  assert(synced.includes(anchor) && synced.includes(manifestUrl), synced);
  assertEqual(client.getAllCartridges().length, 0, 'nothing is cached');
}

// TEST23643: a manifest answered with any other HTTP error is an error
// naming the manifest's URL and that status.
async function test23643_aManifestAnsweredWithAnHttpErrorIsAnErrorNamingItsUrl() {
  for (const status of [403, 500, 503]) {
    const { anchor, manifestUrl, client } = registryAnswering(() => ({ status, body: 'error' }));
    const error = await rejection(client.fetchRegistry(anchor), `${status} is not a manifest`);
    assert(error.includes(`${manifestUrl} answered HTTP ${status}`), error);
    const synced = await rejection(client.syncRepos([anchor]), `${status}: the sync fails`);
    assert(synced.includes(anchor), synced);
  }
}

// TEST23644: a manifest that cannot be read — not JSON, JSON that is not a
// registry, or a registry of another schema — is an error naming the
// registry and what was wrong with it.
async function test23644_anUnreadableManifestIsAnErrorNamingItsUrl() {
  for (const [what, body, cause] of [
    ['not JSON', () => '<html>not found</html>', 'did not parse'],
    ['not a registry', () => '{"cartridges": []}', "schemaVersion 'undefined'"],
    ['another schema', anchor => JSON.stringify({ ...emptyManifestOf(anchor), schemaVersion: '1.0' }), "schemaVersion '1.0'"],
  ]) {
    const { anchor, manifestUrl, client } = registryAnswering(a => ({ status: 200, body: body(a) }));
    const error = await rejection(client.fetchRegistry(anchor), `${what} is not an empty registry`);
    assert(error.includes(anchor) && error.includes(cause), `${what}: ${error}`);
    if (what === 'not JSON') assert(error.includes(manifestUrl), `${what}: ${error}`);
    await rejection(client.syncRepos([anchor]), `${what}: the sync fails`);
  }
}

// TEST23645: a manifest that lists no cartridges reads as a registry with
// none — an ordinary empty result.
async function test23645_aManifestListingNoCartridgesReadsAsEmpty() {
  const { anchor, client } = registryAnswering(a => ({ status: 200, body: JSON.stringify(emptyManifestOf(a)) }));
  assertEqual((await client.fetchRegistry(anchor)).length, 0, 'an empty registry');
  await client.syncRepos([anchor]);
  assertEqual(client.getAllCartridges().length, 0, 'none cached');
}

// TEST13010: a slug is one registry's. A second anchor whose charter names a
// slug another registry already holds is refused at its charter and is never
// given that registry's folder; the registry that holds the slug syncs again
// under its own charter.
async function test13010_aSlugIsOneRegistrys() {
  const first = 'https://first.example/cartridges';
  const second = 'https://second.example/cartridges';
  const manifest = (anchor) => ({
    schemaVersion: '10.0', registryVersion: 6, lastUpdated: '2026-10-24', registryUrl: anchor,
    fabricRegistryUrl: 'https://registry.example/fabric',
    channels: { release: { cartridges: {} }, nightly: { cartridges: {} } },
  });
  const served = (secondSlug) => ({
    [`${first}/charter.json`]: cartridgesCharterJSON(first, 'shared'),
    [`${first}/v6/manifest`]: manifest(first),
    [`${second}/charter.json`]: cartridgesCharterJSON(second, secondSlug),
    [`${second}/v6/manifest`]: manifest(second),
  });
  const client = new CartridgeRepoClient(3600, { fetch: servingFetch(served('shared')) });
  await client.fetchRegistry(first);
  await refusedCharter(client.fetchRegistry(second), CharterErrorKind.REFUSED, 'a second registry with a held slug');
  assertEqual(client.charter(second), null, 'the refused charter is not held');
  await client.fetchRegistry(first);
  assertEqual(client.charter(first).slug, 'shared', 'the holder syncs again under its own charter');
  const own = new CartridgeRepoClient(3600, { fetch: servingFetch(served('second')) });
  await own.fetchRegistry(first);
  await own.fetchRegistry(second);
  assertEqual(own.charter(second).slug, 'second', 'a slug of its own is admitted');
}

// TEST1907: a cartridge's installed version is its newest, dotted numbers
// compared as numbers: 1.174.414 is newer than 1.99.0, though it sorts before
// it as text. Discovery shows that version, and a run uses it.
async function test1907_theNewestVersionIsChosenByNumberNotText() {
  const dirs = ['1.99.0', '1.174.414', '1.9.12', '1.174.9'].map(v => path.join('cart', v));
  assertEqual(newestVersionDir(dirs), path.join('cart', '1.174.414'), 'the newest by number');
  assertEqual(newestVersionDir([]), null, 'none for no directories');
  const root = discoveryMakeTempRoot();
  try {
    for (const [version, manifest] of [['1.99.0', 1], ['1.174.414', 999]]) {
      const json = JSON.stringify({
        name: 'cart', version, channel: 'nightly', registry_url: null, entry: 'cart',
        installed_at: '2024-01-01T00:00:00Z', fabric_manifest_version: manifest,
      });
      discoveryInstallFixture(root, 'dev', 'nightly', 'cart', version, json, 'cart');
    }
    const out = await discoverCartridges(root, new DiscoveryIdentity({ channel: 'nightly', registryUrl: null, fabricManifestVersion: 1, cartridgeRegistryVersion: 1 }));
    // 1.174.414 is the one shown, and it is stamped for another manifest, so
    // the cartridge is refused rather than 1.99.0 being probed.
    discoveryExpectIncompatible(out, CartridgeAttachmentErrorKind.FABRIC_MANIFEST_VERSION_MISMATCH);
    assertEqual(out[0].version, '1.174.414', 'the newest version is the one shown');
  } finally {
    discoveryRemoveRoot(root);
  }
}

// TEST1908: a cartridge stamped for another fabric manifest is refused naming
// it, its version, its manifest and the host's, with the remedy that fits
// where it came from: a registry install is installed again, a dev cartridge
// rebuilt, and a bundled one means the build is wrong.
function test1908_aManifestRefusalNamesBothManifestsAndTheRemedy() {
  const terms = { channel: 'release', fabricManifestVersion: 13 };
  const stamped = (installedFrom, registryUrl, fabricManifestVersion) => new CartridgeJson({
    name: 'imagecartridge', version: '1.174.414', channel: 'release', registryUrl, entry: 'imagecartridge',
    installedAt: '2024-01-01T00:00:00Z', installedFrom, fabricManifestVersion,
  });
  const admitted = cartridgeAdmission(stamped(CartridgeInstallSource.REGISTRY, CARTRIDGES_ANCHOR, 13), terms);
  assertEqual(admitted.refusal, null, 'a cartridge stamped for this host is attached');
  assertEqual(admitted.bundled, null, 'and its caps are learned by starting it');
  const refused = (installedFrom, registryUrl) => {
    const r = cartridgeAdmission(stamped(installedFrom, registryUrl, 12), terms).refusal;
    assert(r !== null, 'stamped for 12, refused by a host at 13');
    return r;
  };
  const installed = refused(CartridgeInstallSource.REGISTRY, CARTRIDGES_ANCHOR);
  assertEqual(installed.kind, CartridgeAttachmentErrorKind.FABRIC_MANIFEST_VERSION_MISMATCH, 'the kind');
  assertEqual(installed.message,
    'imagecartridge 1.174.414 was installed for fabric manifest 12, and this host reads '
    + 'fabric manifest 13. Remove it and install it again from its registry.', 'the message');
  // Provenance other than `bundle` carries no meaning: a registryUrl is what
  // makes it a registry install.
  assertEqual(refused(null, CARTRIDGES_ANCHOR).message, installed.message, 'provenance aside from bundle is not read');
  const rebuild = 'Rebuild it with MFR_FABRIC_MANIFEST_VERSION=13 and install it again.';
  assert(refused(CartridgeInstallSource.DEV, null).message.endsWith(rebuild), 'a dev cartridge is rebuilt');
  assert(refused(null, null).message.endsWith(rebuild), 'no registry is a dev cartridge');
  assert(refused(CartridgeInstallSource.BUNDLE, CARTRIDGES_ANCHOR).message
    .endsWith('its bundle holds a cartridge for another fabric manifest.'), 'a bundled one is the build\'s');
}

// TEST1878: a cartridge marked `installed_from: bundle` that nothing vouches
// for is refused as misplaced before the probe, on every platform. This
// library verifies no bundle manifest, so every bundled cartridge it finds is
// one nothing vouches for.
async function test1878_aBundledCartridgeIsRefusedWhereNothingProvesIt() {
  const root = discoveryMakeTempRoot();
  try {
    // Dev slug (null registry) but installed_from=bundle — placement is
    // self-consistent (null→dev), so it passes readFromDir and reaches the
    // bundled-cartridge gate, which has nothing to vouch for it.
    const json = JSON.stringify({
      name: 'cart', version: '1.0.0', channel: 'nightly', registry_url: null, entry: 'cart',
      installed_at: '2024-01-01T00:00:00Z', installed_from: 'bundle', fabric_manifest_version: 1,
    });
    discoveryInstallFixture(root, 'dev', 'nightly', 'cart', '1.0.0', json, 'cart');
    const out = await discoverCartridges(root, new DiscoveryIdentity({ channel: 'nightly', registryUrl: null, fabricManifestVersion: 1, cartridgeRegistryVersion: 1 }));
    discoveryExpectIncompatible(out, CartridgeAttachmentErrorKind.MISPLACED);
    assert(out[0].error.message.includes('bundled cartridge integrity'),
      `message should name the bundled-integrity failure: ${out[0].error.message}`);
  } finally {
    discoveryRemoveRoot(root);
  }
}

// ============================================================================
// media_urn.rs: TEST1294-TEST1302 (MediaUrn predicates)
// ============================================================================

// TEST546: is_image returns true only when image marker tag is present; a format conforms to its own medium and to no other
function test546_isImage() {
  assert(MediaUrn.fromString(MEDIA_PNG).isImage(), 'MEDIA_PNG should be image');
  assert(MediaUrn.fromString('media:ext=png;image;thumbnail').isImage(), 'media:ext=png;image;thumbnail should be image');
  assert(MediaUrn.fromString('media:ext=jpg;image').isImage(), 'media:ext=jpg;image should be image');
  // Non-image types
  assert(!MediaUrn.fromString(MEDIA_PDF).isImage(), 'MEDIA_PDF should not be image');
  assert(!MediaUrn.fromString(MEDIA_STRING).isImage(), 'MEDIA_STRING should not be image');
  assert(!MediaUrn.fromString(MEDIA_AUDIO).isImage(), 'MEDIA_AUDIO should not be image');
  assert(!MediaUrn.fromString(MEDIA_VIDEO).isImage(), 'MEDIA_VIDEO should not be image');

  // The medium itself, and what its formats are to it.
  const image = MediaUrn.fromString(MEDIA_IMAGE);
  const document = MediaUrn.fromString(MEDIA_DOCUMENT);
  const png = MediaUrn.fromString(MEDIA_PNG);
  const pdf = MediaUrn.fromString(MEDIA_PDF);
  assert(image.isImage(), 'MEDIA_IMAGE should be image');
  assert(!document.isImage(), 'MEDIA_DOCUMENT should not be image');
  assert(png.conformsTo(image), 'a png is an image');
  assert(pdf.conformsTo(document), 'a pdf is a document');
  assert(!png.conformsTo(document), 'a png is not a document');
  assert(!pdf.conformsTo(image), 'a pdf is not an image');
  // The medium is wider than any one format of it.
  assert(!image.conformsTo(png), 'an image is not necessarily a png');
}

// TEST547: is_audio returns true only when audio marker tag is present
function test547_isAudio() {
  assert(MediaUrn.fromString(MEDIA_AUDIO).isAudio(), 'MEDIA_AUDIO should be audio');
  assert(MediaUrn.fromString(MEDIA_WAV).isAudio(), 'MEDIA_WAV should be audio');
  assert(MediaUrn.fromString('media:audio;ext=mp3').isAudio(), 'media:audio;ext=mp3 should be audio');
  // Non-audio types
  assert(!MediaUrn.fromString(MEDIA_VIDEO).isAudio(), 'MEDIA_VIDEO should not be audio');
  assert(!MediaUrn.fromString(MEDIA_PNG).isAudio(), 'MEDIA_PNG should not be audio');
  assert(!MediaUrn.fromString(MEDIA_STRING).isAudio(), 'MEDIA_STRING should not be audio');
}

// TEST548: is_video returns true only when video marker tag is present
function test548_isVideo() {
  assert(MediaUrn.fromString(MEDIA_VIDEO).isVideo(), 'MEDIA_VIDEO should be video');
  assert(MediaUrn.fromString('media:ext=mp4;video').isVideo(), 'media:ext=mp4;video should be video');
  // Non-video types
  assert(!MediaUrn.fromString(MEDIA_AUDIO).isVideo(), 'MEDIA_AUDIO should not be video');
  assert(!MediaUrn.fromString(MEDIA_PNG).isVideo(), 'MEDIA_PNG should not be video');
  assert(!MediaUrn.fromString(MEDIA_STRING).isVideo(), 'MEDIA_STRING should not be video');
}

// TEST549: is_numeric returns true only when numeric marker tag is present
function test549_isNumeric() {
  assert(MediaUrn.fromString(MEDIA_INTEGER).isNumeric(), 'MEDIA_INTEGER should be numeric');
  assert(MediaUrn.fromString(MEDIA_NUMBER).isNumeric(), 'MEDIA_NUMBER should be numeric');
  assert(MediaUrn.fromString(MEDIA_INTEGER_LIST).isNumeric(), 'MEDIA_INTEGER_LIST should be numeric');
  assert(MediaUrn.fromString(MEDIA_NUMBER_LIST).isNumeric(), 'MEDIA_NUMBER_LIST should be numeric');
  // Non-numeric types
  assert(!MediaUrn.fromString(MEDIA_STRING).isNumeric(), 'MEDIA_STRING should not be numeric');
  assert(!MediaUrn.fromString(MEDIA_BOOLEAN).isNumeric(), 'MEDIA_BOOLEAN should not be numeric');
  assert(!MediaUrn.fromString(MEDIA_IDENTITY).isNumeric(), 'MEDIA_IDENTITY should not be numeric');
}

// TEST550: is_bool returns true only when bool marker tag is present
function test550_isBool() {
  assert(MediaUrn.fromString(MEDIA_BOOLEAN).isBool(), 'MEDIA_BOOLEAN should be bool');
  assert(MediaUrn.fromString(MEDIA_BOOLEAN_LIST).isBool(), 'MEDIA_BOOLEAN_LIST should be bool');
  // MEDIA_DECISION is now a JSON record type (not bool)
  assert(!MediaUrn.fromString(MEDIA_DECISION).isBool(), 'MEDIA_DECISION should not be bool (it is a JSON record now)');
  // Non-bool types
  assert(!MediaUrn.fromString(MEDIA_STRING).isBool(), 'MEDIA_STRING should not be bool');
  assert(!MediaUrn.fromString(MEDIA_INTEGER).isBool(), 'MEDIA_INTEGER should not be bool');
  assert(!MediaUrn.fromString(MEDIA_IDENTITY).isBool(), 'MEDIA_IDENTITY should not be bool');
}

// TEST551: is_file_path returns true for the single file-path media URN, false for everything else. There is no "array" variant — cardinality is carried by is_sequence on the wire, not by URN tags.
function test551_isFilePath() {
  assert(MediaUrn.fromString(MEDIA_FILE_PATH).isFilePath(), 'MEDIA_FILE_PATH should be file-path');
  assert(!MediaUrn.fromString(MEDIA_STRING).isFilePath(), 'MEDIA_STRING should not be file-path');
  assert(!MediaUrn.fromString(MEDIA_IDENTITY).isFilePath(), 'MEDIA_IDENTITY should not be file-path');
}

// TEST553: is_live_feed returns true for every URN carrying the `live` marker tag (the reference-media family the runtime resolves via providers), false for everything else — including content URNs a feed delivers.
function test553_isLiveFeed() {
  assert(MediaUrn.fromString('media:live').isLiveFeed(), 'media:live should be live-feed');
  assert(MediaUrn.fromString('media:live;synthetic').isLiveFeed(), 'media:live;synthetic should be live-feed');
  assert(MediaUrn.fromString('media:audio;live;microphone').isLiveFeed(), 'microphone URN should be live-feed');
  assert(!MediaUrn.fromString(MEDIA_STRING).isLiveFeed(), 'MEDIA_STRING should not be live-feed');
  assert(!MediaUrn.fromString(MEDIA_FILE_PATH).isLiveFeed(), 'MEDIA_FILE_PATH should not be live-feed');
  assert(!MediaUrn.fromString('media:audio;pcm').isLiveFeed(), 'feed CONTENT urns should not be live-feed');
}

// Mirror-specific coverage: isCollection returns true when collection marker tag is present
// Mirror-specific coverage: N/A for JS (MEDIA_COLLECTION constants removed - no longer exists)
function test6272_isCollection() {
  // Skip - collection types removed from capdag
}

// TEST555: N/A for JS (with_tag/without_tag on MediaUrn - JS MediaUrn does not have these methods)

// TEST556: N/A for JS (image_media_urn_for_ext helper not in JS)

// TEST557: N/A for JS (audio_media_urn_for_ext helper not in JS)

// TEST852: LUB of identical URNs returns the same URN
function test852_lubIdentical() {
  const pdf = MediaUrn.fromString('media:document;ext=pdf');
  assert(MediaUrn.leastUpperBound([pdf, pdf]).isEquivalent(pdf), 'LUB of pdf and pdf is pdf');
}

// TEST853: LUB keeps a shared key with differing values as the set of them:
// both inputs HAVE an ext (pdf vs png), so the bound is media:ext=pdf|png,
// which generic caps like in="media:ext" accept — not the trivial media:. The
// image marker is only on one side, so it is dropped.
function test853_lubSharedKeyKeepsTheValues() {
  const pdf = MediaUrn.fromString('media:document;ext=pdf');
  const png = MediaUrn.fromString('media:ext=png;image');
  const lub = MediaUrn.leastUpperBound([pdf, png]);
  assertEqual(lub.toString(), 'media:ext=pdf|png', 'the bound is the set of both values');
  assert(lub.conformsTo(MediaUrn.fromString('media:ext')), 'the bound is inside media:ext');
  assert(pdf.conformsTo(lub) && png.conformsTo(lub), 'every input conforms to the LUB');
}

// TEST854: LUB keeps common tags, drops differing ones. Both inputs are UTF-8
// text (shared enc=utf8) but differ in structure (list vs record).
function test854_lubPartialOverlap() {
  const lub = MediaUrn.leastUpperBound([
    MediaUrn.fromString('media:enc=utf8;list'),
    MediaUrn.fromString('media:enc=utf8;record'),
  ]);
  assert(lub.isEquivalent(MediaUrn.fromString('media:enc=utf8')),
    `LUB should be media:enc=utf8 but got ${lub.toString()}`);
}

// TEST855: LUB of list and non-list drops list tag
function test855_lubListVsScalar() {
  const lub = MediaUrn.leastUpperBound([
    MediaUrn.fromString('media:enc=utf8;fmt=json;list'),
    MediaUrn.fromString('media:enc=utf8;fmt=json'),
  ]);
  assert(lub.isEquivalent(MediaUrn.fromString('media:enc=utf8;fmt=json')),
    `LUB should drop list tag, got ${lub.toString()}`);
}

// TEST856: LUB of empty input returns universal type
function test856_lubEmpty() {
  assert(MediaUrn.leastUpperBound([]).isEquivalent(MediaUrn.fromString('media:')), 'LUB of nothing is media:');
}

// TEST857: LUB of single input returns that input
function test857_lubSingle() {
  const pdf = MediaUrn.fromString('media:document;ext=pdf');
  assert(MediaUrn.leastUpperBound([pdf]).isEquivalent(pdf), 'LUB of pdf alone is pdf');
}

// TEST858: LUB with three+ inputs narrows correctly
function test858_lubThreeInputs() {
  const a = MediaUrn.fromString('media:enc=utf8;fmt=json;list;record');
  const b = MediaUrn.fromString('media:enc=utf8;fmt=csv;list;record');
  const c = MediaUrn.fromString('media:enc=utf8;fmt=ndjson;list');
  const lub = MediaUrn.leastUpperBound([a, b, c]);
  // All three are UTF-8 lists and all three HAVE a fmt (json/csv/ndjson —
  // differing values → one of them); record is on a and b only → dropped.
  assertEqual(lub.toString(), 'media:enc=utf8;fmt=csv|json|ndjson;list', 'the bound');
  assert(a.conformsTo(lub) && b.conformsTo(lub) && c.conformsTo(lub), 'every input conforms to the LUB');
}

// TEST859: LUB with valued tags (non-marker) that differ keeps both values
function test859_lubValuedTags() {
  const lub = MediaUrn.leastUpperBound([
    MediaUrn.fromString('media:ext=png;image'),
    MediaUrn.fromString('media:ext=jpeg;image'),
  ]);
  assertEqual(lub.toString(), 'media:ext=jpeg|png;image', 'the bound keeps both values');
}

// TEST7231: a media type splits into the shapes it may have — absence apart
// from presence, each value of a set apart — and ends on the bookends those
// shapes are, read complete; one shape that is no bookend ends it on none.
function test7231_aMediaTypeSplitsIntoItsShapesAndEndsOnTheirBookends() {
  const texts = urns => urns.map(u => u.toString()).sort();
  assertEqual(JSON.stringify(texts(MediaUrn.fromString('media:enc=utf8;fmt=json;?list').splits())),
    JSON.stringify(['media:enc=utf8;fmt=json;!list', 'media:enc=utf8;fmt=json;list']),
    'absence apart from presence');
  assertEqual(JSON.stringify(texts(MediaUrn.fromString('media:ext=jpeg|png;image').splits())),
    JSON.stringify(['media:ext=jpeg;image', 'media:ext=png;image']),
    'each value of the set apart');

  const saved = MediaUrn.fromString('media:enc=utf8;ext=json;fmt=json;?list;?record');
  const files = [
    'media:enc=utf8;ext=json;fmt=json',
    'media:enc=utf8;ext=json;fmt=json;list',
    'media:enc=utf8;ext=json;fmt=json;record',
    'media:enc=utf8;ext=json;fmt=json;list;record',
  ].map(f => MediaUrn.fromString(f));
  const ends = saved.endsOn(files);
  assert(ends !== null, 'every shape is one of the bookends');
  assertEqual(JSON.stringify(texts(ends)), JSON.stringify(texts(files)), 'one bookend for each shape');
  assertEqual(saved.endsOn(files.slice(1)), null,
    'without a file type for JSON that is neither a list nor a record, one shape is no bookend');
}

// TEST558: predicates are consistent with constants — every constant triggers exactly the expected predicates
function test558_predicateConstantConsistency() {
  // MEDIA_INTEGER must be numeric, scalar, NOT enc-bearing/bool/image/list.
  // Integers carry no enc= (a number is not a character-encoded string).
  const intUrn = MediaUrn.fromString(MEDIA_INTEGER);
  assert(intUrn.isNumeric(), 'MEDIA_INTEGER must be numeric');
  assert(intUrn.getTag('enc') === undefined, 'MEDIA_INTEGER must not carry enc');
  assert(intUrn.isScalar(), 'MEDIA_INTEGER must be scalar');
  assert(!intUrn.isBool(), 'MEDIA_INTEGER must not be bool');
  assert(!intUrn.isImage(), 'MEDIA_INTEGER must not be image');
  assert(!intUrn.isList(), 'MEDIA_INTEGER must not be list');

  // MEDIA_BOOLEAN must be bool, its own kind (no enc), scalar, NOT numeric
  const boolUrn = MediaUrn.fromString(MEDIA_BOOLEAN);
  assert(boolUrn.isBool(), 'MEDIA_BOOLEAN must be bool');
  assert(boolUrn.getTag('enc') === undefined, 'MEDIA_BOOLEAN must not carry enc');
  assert(boolUrn.isScalar(), 'MEDIA_BOOLEAN must be scalar');
  assert(!boolUrn.isNumeric(), 'MEDIA_BOOLEAN must not be numeric');

  // MEDIA_JSON must be json, record, scalar, NOT list — and, being characters,
  // carries enc=utf8 (fmt= says how the characters are structured).
  const jsonUrn = MediaUrn.fromString(MEDIA_JSON);
  assert(jsonUrn.isJson(), 'MEDIA_JSON must be json');
  assert(jsonUrn.exactValue('enc') === 'utf8', 'MEDIA_JSON must carry enc=utf8');
  assert(jsonUrn.isRecord(), 'MEDIA_JSON must be record');
  assert(jsonUrn.isScalar(), 'MEDIA_JSON must be scalar (no list marker)');
  assert(!jsonUrn.isList(), 'MEDIA_JSON must not be list');

  // MEDIA_VOID is void, NOT numeric, and carries no enc tag
  const voidUrn = MediaUrn.fromString(MEDIA_VOID);
  assert(voidUrn.isVoid(), 'MEDIA_VOID must be void');
  assert(voidUrn.getTag('enc') === undefined, 'MEDIA_VOID must not carry enc');
  assert(!voidUrn.isNumeric(), 'MEDIA_VOID must not be numeric');
}

// ============================================================================
// cap_urn.rs: TEST1303-TEST1307 (CapUrn tier tests)
// ============================================================================

// TEST559: without_tag removes tag, rejects structural keys, case-insensitive for keys
function test559_withoutTag() {
  const cap = CapUrn.fromString('cap:in="media:void";test;ext=pdf;out="media:void"');
  const removed = cap.withoutTag('ext');
  assertEqual(removed.getTag('ext'), undefined, 'withoutTag should remove ext');
  assert(removed.hasMarkerTag('test'), 'withoutTag should preserve op');

  // Case-insensitive removal
  const removed2 = cap.withoutTag('EXT');
  assertEqual(removed2.getTag('ext'), undefined, 'withoutTag should be case-insensitive');

  assertThrows(() => cap.withoutTag('in'), ErrorCodes.INVALID_TAG_FORMAT, 'withoutTag must reject in');
  assertThrows(() => cap.withoutTag('out'), ErrorCodes.INVALID_TAG_FORMAT, 'withoutTag must reject out');
  assertThrows(() => cap.withoutTag('effect'), ErrorCodes.INVALID_TAG_FORMAT, 'withoutTag must reject effect');

  // Removing non-existent tag is no-op
  const same3 = cap.withoutTag('nonexistent');
  assert(same3.equals(cap), 'Removing non-existent tag is no-op');
}

// TEST560: with_in_spec and with_out_spec change direction specs
function test560_withInOutSpec() {
  const cap = CapUrn.fromString('cap:in="media:void";test;out="media:void"');

  const changedIn = cap.withInSpec('media:');
  assertEqual(changedIn.getInSpec(), 'media:', 'withInSpec should change inSpec');
  assertEqual(changedIn.getOutSpec(), 'media:void', 'withInSpec should preserve outSpec');
  assert(changedIn.hasMarkerTag('test'), 'withInSpec should preserve tags');

  const changedOut = cap.withOutSpec('media:string');
  assertEqual(changedOut.getInSpec(), 'media:void', 'withOutSpec should preserve inSpec');
  assertEqual(changedOut.getOutSpec(), 'media:string', 'withOutSpec should change outSpec');

  // Chain both
  const changedBoth = cap.withInSpec('media:document;ext=pdf').withOutSpec(MEDIA_TXT);
  assertEqual(changedBoth.getInSpec(), 'media:document;ext=pdf', 'Chain should set inSpec');
  assertEqual(changedBoth.getOutSpec(), 'media:enc=utf8;ext=txt;text=prose', 'Chain should set outSpec');

  const identity = CapUrn.fromString('cap:effect=none');
  assertThrows(
    () => identity.withOutSpec('media:document;ext=pdf'),
    ErrorCodes.ILLEGAL_DECLARATION,
    'withOutSpec must revalidate admissibility'
  );
}

// TEST561: N/A for JS (in_media_urn/out_media_urn not in JS CapUrn)

// TEST562: N/A for JS (canonical_option not in JS CapUrn)

// TEST563: CapMatcher::find_all_matches returns every serving cap in ranking order, closest to the request first
function test563_findAllMatches() {
  const pdf = CapUrn.fromString('cap:in="media:void";test;ext=pdf;out="media:void"');
  const exact = CapUrn.fromString('cap:in="media:void";test;out="media:void"');
  const different = CapUrn.fromString('cap:in="media:void";different;out="media:void"');

  const request = CapUrn.fromString('cap:in="media:void";test;out="media:void"');
  const matches = CapMatcher.findAllMatches([pdf, exact, different], request);

  // The two test caps serve the request; the different one does not. The
  // exact match ranks before the more specific refinement.
  assertEqual(matches.length, 2, 'The two test caps serve the request');
  assert(matches[0] === exact, 'The exact match ranks first');
  assert(matches[1] === pdf, 'The refinement ranks second');
}

// TEST477: CapMatcher keeps the first registered of candidates the ranking cannot tell apart
function test477_matcherFirstRegisteredOfEqualRankWins() {
  const zeta = CapUrn.fromString('cap:engine=zeta;in="media:document;ext=pdf";out="media:ext=png;image";thumbnail');
  const alpha = CapUrn.fromString('cap:engine=alpha;in="media:document;ext=pdf";out="media:ext=png;image";thumbnail');
  const request = CapUrn.fromString('cap:in="media:document;ext=pdf";out="media:ext=png;image";thumbnail');

  // Both serve the request, and they rank alike.
  assert(zeta.isDispatchable(request), 'zeta serves the request');
  assert(alpha.isDispatchable(request), 'alpha serves the request');
  assertEqual(zeta.specificity(), alpha.specificity(), 'zeta and alpha are equally specific');

  for (const order of [[zeta, alpha], [alpha, zeta]]) {
    assert(CapMatcher.findBestMatch(order, request) === order[0], 'The first registered is chosen');
    const matches = CapMatcher.findAllMatches(order, request);
    assertEqual(matches.length, 2, 'Both serve the request');
    assert(matches[0] === order[0] && matches[1] === order[1], 'Equal caps keep their registration order');
  }
}

// TEST484: CapMatcher chooses among the caps that serve the request, never among those the request accepts as a pattern
function test484_matcherRanksServingCapsNotAcceptedOnes() {
  const request = CapUrn.fromString('cap:extract;in="media:document;ext=pdf";out=media:record');
  // Takes any document, so it takes the pdf the request sends.
  const broader = CapUrn.fromString('cap:extract;in=media:document;out=media:record');
  // Takes only a version-2 pdf, so not every pdf the request may send.
  const narrower = CapUrn.fromString('cap:extract;in="media:document;ext=pdf;v=2";out=media:record');

  assert(broader.isDispatchable(request), 'The broader cap serves the request');
  assert(!narrower.isDispatchable(request), 'The narrower cap does not serve the request');
  // Read as a pattern, the request fits the narrower cap and not the broader
  // one, and the narrower one is the more specific.
  assert(request.accepts(narrower), 'The request as a pattern fits the narrower cap');
  assert(!request.accepts(broader), 'The request as a pattern does not fit the broader cap');
  assert(narrower.specificity() > broader.specificity(), 'The narrower cap is the more specific');

  assert(CapMatcher.findBestMatch([broader, narrower], request) === broader, 'The serving cap is chosen');
  const matches = CapMatcher.findAllMatches([broader, narrower], request);
  assertEqual(matches.length, 1, 'Only the broader cap serves');
  assert(matches[0] === broader, 'Only the broader cap serves');

  // Nothing serves when only the narrower cap is registered.
  assertEqual(CapMatcher.findBestMatch([narrower], request), null, 'Nothing serves');
  assertEqual(CapMatcher.findAllMatches([narrower], request).length, 0, 'Nothing serves');
}

// TEST564: CapMatcher::are_compatible detects bidirectional overlap
function test564_areCompatible() {
  const caps1 = [
    CapUrn.fromString('cap:in="media:void";test;out="media:void"'),
  ];
  const caps2 = [
    CapUrn.fromString('cap:in="media:void";test;ext=pdf;out="media:void"'),
  ];
  const caps3 = [
    CapUrn.fromString('cap:in="media:void";different;out="media:void"'),
  ];

  // caps1 (test) accepts caps2 (test;ext=pdf) -> compatible
  assert(CapMatcher.areCompatible(caps1, caps2), 'caps1 and caps2 should be compatible');

  // caps1 (test) vs caps3 (different) -> not compatible
  assert(!CapMatcher.areCompatible(caps1, caps3), 'caps1 and caps3 should not be compatible');

  // Empty sets are not compatible
  assert(!CapMatcher.areCompatible([], caps1), 'Empty vs non-empty should not be compatible');
  assert(!CapMatcher.areCompatible(caps1, []), 'Non-empty vs empty should not be compatible');
}

// TEST565: N/A for JS (tags_to_string not in JS CapUrn)

// TEST566: with_tag rejects structural keys
function test566_withTagRejectsStructuralKeys() {
  const cap = CapUrn.fromString('cap:in="media:void";test;out="media:void"');
  assertThrows(() => cap.withTag('in', Constraint.exact('media:')), ErrorCodes.INVALID_TAG_FORMAT, 'withTag must reject in');
  assertThrows(() => cap.withTag('out', Constraint.exact('media:')), ErrorCodes.INVALID_TAG_FORMAT, 'withTag must reject out');
  assertThrows(() => cap.withTag('effect', Constraint.exact('none')), ErrorCodes.INVALID_TAG_FORMAT, 'withTag must reject effect');
}

// TEST6544: builder rejects structural keys on tag/marker
function test6544_builderRejectsStructuralKeys() {
  assertThrows(
    () => new CapUrnBuilder().tag('in', 'media:void'),
    ErrorCodes.INVALID_TAG_FORMAT,
    'builder.tag must reject structural in'
  );
  assertThrows(
    () => new CapUrnBuilder().marker('effect'),
    ErrorCodes.INVALID_TAG_FORMAT,
    'builder.marker must reject structural effect'
  );
  assertThrows(
    () => new CapUrnBuilder().inSpec('media:void').outSpec('media:record').tag('123', 'value').build(),
    ErrorCodes.INVALID_CHARACTER,
    'builder.build must reject invalid non-structural tags'
  );
}

// TEST1294: RULE15 - void-input cap with stdin source rejected
function test1294_rule15VoidInputWithStdinRejected() {
  const urn = CapUrn.fromString('cap:in="media:void";test;out="media:string"');
  const cap = new Cap(urn, 'Test', ['test-cmd']);
  const stdinSource = ArgSource.fromJSON({ stdin: 'media:string' });
  cap.args = [new CapArg('media:string', 'string', true, [stdinSource])];
  try {
    validateCapArgs(cap);
    assert(false, 'Should have thrown RULE15 for void input with stdin');
  } catch (e) {
    assert(e instanceof ValidationError, 'Should be ValidationError');
    assert(e.message.includes('RULE15'), 'Should mention RULE15: ' + e.message);
  }
}

// TEST1295: RULE15 - non-void-input cap without stdin source rejected
function test1295_rule15NonVoidInputWithoutStdinRejected() {
  const urn = CapUrn.fromString('cap:in="media:string";test;out="media:string"');
  const cap = new Cap(urn, 'Test', ['test-cmd']);
  const posSource = ArgSource.fromJSON({ cli_flag: '--name' });
  cap.args = [new CapArg('media:string', 'string', true, [posSource])];
  try {
    validateCapArgs(cap);
    assert(false, 'Should have thrown RULE15 for non-void input without stdin');
  } catch (e) {
    assert(e instanceof ValidationError, 'Should be ValidationError');
    assert(e.message.includes('RULE15'), 'Should mention RULE15: ' + e.message);
  }
}

// TEST1296: RULE15 - void-input cap with only cli_flag sources passes
function test1296_rule15VoidInputCliFlagOnly() {
  const urn = CapUrn.fromString('cap:in="media:void";test;out="media:string"');
  const cap = new Cap(urn, 'Test', ['test-cmd']);
  const flagSource = ArgSource.fromJSON({ cli_flag: '--name' });
  cap.args = [new CapArg('media:string', 'string', true, [flagSource])];
  // Should not throw
  validateCapArgs(cap);
}

// TEST1953: RULE14 — `streaming: true` is accepted on the main input (the
// stdin arg equivalent to `in=`), survives the JSON round-trip, and is refused
// on any other argument: a side option has no wire stream, so it has nothing
// to consume incrementally, and the rule keeps the executor's hop rule
// one-dimensional.
function test1953_rule14StreamingOnlyOnMainInput() {
  const urn = CapUrn.fromString('cap:in="media:string";test;out="media:string"');
  const ok = new Cap(urn, 'Test', ['test-cmd']);
  const main = new CapArg('media:string', 'string', true, [ArgSource.fromJSON({ stdin: 'media:string' })], { streaming: true });
  ok.args = [main];
  validateCapArgs(ok);
  assert(CapArg.fromJSON(main.toJSON()).streaming === true, 'streaming survives the JSON round-trip');
  assert(!('streaming' in new CapArg('media:string', 'string2', true, []).toJSON()), 'streaming is omitted when false, like is_sequence');

  const bad = new Cap(CapUrn.fromString('cap:in="media:string";test;out="media:string"'), 'Test', ['test-cmd']);
  bad.args = [
    new CapArg('media:string', 'string3', true, [ArgSource.fromJSON({ stdin: 'media:string' })]),
    new CapArg('media:integer;numeric', 'integer', false, [ArgSource.fromJSON({ cli_flag: '--count' })], { streaming: true }),
  ];
  try {
    validateCapArgs(bad);
    assert(false, 'Should have thrown RULE14 for a streaming side option');
  } catch (e) {
    assert(e instanceof ValidationError, 'Should be ValidationError');
    assert(e.message.includes('RULE14'), 'Should mention RULE14: ' + e.message);
    assert(e.message.includes('media:integer;numeric'), 'Should name the offending arg: ' + e.message);
  }
}

// TEST1964: a definition field this capdag does not know is a NEWER fabric,
// not noise — parsing refuses it, naming the key, for arguments and outputs
// alike. The field being dropped is how a cartridge built on an older capdag
// once advertised a `streaming` input as bounded.
function test1964_unknownDefinitionFieldIsRefused() {
  let threw = null;
  try {
    CapArg.fromJSON({ media_urn: 'media:string', name: 'text', required: true, sources: [{ stdin: 'media:string' }], chunking: 'adaptive' });
  } catch (e) { threw = e; }
  assert(threw !== null && threw.message.includes('chunking'), 'an unknown arg field must be refused by name: ' + (threw && threw.message));
  assert(CapArg.fromJSON({ media_urn: 'media:string', name: 'text', required: true, sources: [{ stdin: 'media:string' }], streaming: true }).streaming === true);

  const capJson = new Cap(CapUrn.fromString('cap:in="media:string";test;out="media:string"'), 'Test', ['test-cmd']).toJSON();
  capJson.outputs = [{ media_urn: 'media:string', name: 'text', output_description: 'x', windowed: true }];
  threw = null;
  try { Cap.fromJSON(capJson); } catch (e) { threw = e; }
  assert(threw !== null && threw.message.includes('windowed'), 'an unknown output field must be refused by name: ' + (threw && threw.message));

  // A definition without its name is not one this capdag reads: the name is
  // how a machine says which arg or output it means.
  for (const [what, read] of [
    ['cap argument', () => CapArg.fromJSON({ media_urn: 'media:string', required: true, sources: [{ stdin: 'media:string' }] })],
    ['cap output', () => CapOutput.fromJSON({ media_urn: 'media:string', output_description: 'x' })],
  ]) {
    threw = null;
    try { read(); } catch (e) { threw = e; }
    assert(threw !== null && threw.message.includes('missing field `name`') && threw.message.includes(what),
      `${what}: ${threw && threw.message}`);
  }
}

// TEST1297: RULE15 - non-void-input cap with stdin source passes
function test1297_rule15NonVoidInputWithStdin() {
  const urn = CapUrn.fromString('cap:in="media:string";test;out="media:string"');
  const cap = new Cap(urn, 'Test', ['test-cmd']);
  const stdinSource = ArgSource.fromJSON({ stdin: 'media:string' });
  cap.args = [new CapArg('media:string', 'string', true, [stdinSource])];
  // Should not throw
  validateCapArgs(cap);
}

// ============================================================================
// Definition rules: named arguments, the type an argument accepts, and a cap's
// outputs (RULE3, RULE15, RULE17-RULE22)
// ============================================================================

function capIssue(check) {
  try {
    check();
  } catch (e) {
    assert(e instanceof ValidationError, `expected a ValidationError, got ${e && e.message}`);
    return e.message;
  }
  throw new Error('Assertion failed: the definition must be refused');
}

function capWithArgs(urn, args) {
  const cap = new Cap(CapUrn.fromString(urn), 'Test', ['cmd']);
  for (const arg of args) cap.addArg(arg);
  return cap;
}

const VOID_CAP = 'cap:in="media:void";test;out="media:void"';
const TEXT_CAP = 'cap:in="media:enc=utf8";test;out="media:void"';
const flagArg = (urn, name, flag) => new CapArg(urn, name, false, [new ArgSource({ cli_flag: flag })]);
const stdinArg = (urn, name, stdin) => new CapArg(urn, name, true, [new ArgSource({ stdin })]);

// TEST580: RULE3 - two args that declare a stdin source are rejected
function test580_rule3TwoStdinArgsRejected() {
  const err = capIssue(() => validateCapArgs(capWithArgs(TEXT_CAP, [
    stdinArg(MEDIA_STRING, 'input', 'media:enc=utf8'),
    stdinArg(MEDIA_INTEGER, 'other', 'media:'),
  ])));
  assert(err.includes('RULE3'), 'Error should mention RULE3: ' + err);
  // Both arguments are named, by the URNs that identify them.
  assert(err.includes(MEDIA_STRING) && err.includes(MEDIA_INTEGER), err);
}

// TEST581: RULE3 - two stdin args are rejected even when their stdin URNs are identical
//
// The rule used to allow this ("multiple stdin sources with the same URN is OK"), on the
// reasoning that one stdin stream can only be one type. A cap has one main input: two args
// that both claim it leave nothing to say which of them a piped value is.
function test581_rule3IdenticalStdinUrnsAreStillTwoMainInputs() {
  const err = capIssue(() => validateCapArgs(capWithArgs(TEXT_CAP, [
    stdinArg(MEDIA_STRING, 'input', 'media:enc=utf8'),
    stdinArg(MEDIA_INTEGER, 'other', 'media:enc=utf8'),
  ])));
  assert(err.includes('RULE3'), 'Error should mention RULE3: ' + err);
  // One is the main input; a cap of one is fine.
  validateCapArgs(capWithArgs(TEXT_CAP, [stdinArg(MEDIA_STRING, 'input', 'media:enc=utf8')]));
}

// TEST12705: RULE15 - the stdin argument's URN is the cap's `in=`, as a
// tagged URN: the same tags in another order pass, another type does not.
function test12705_rule15TheStdinArgumentIsTheCapsInput() {
  const capOf = stdin => capWithArgs('cap:in="media:document;ext=pdf";test;out="media:record"', [
    stdinArg('media:enc=utf8;file-path', 'document', stdin),
  ]);
  validateCapArgs(capOf('media:document;ext=pdf'));
  validateCapArgs(capOf('media:ext=pdf;document'));  // tag order is not identity
  const err = capIssue(() => validateCapArgs(capOf('media:document')));
  assert(err.includes('RULE15') && err.includes('media:document;ext=pdf'), err);
}

// TEST12706: RULE17 - every argument has a well-formed name, unique in its cap.
function test12706_rule17ArgumentNames() {
  // Two args, two names: fine. A name says nothing of the URN it labels.
  validateCapArgs(capWithArgs(VOID_CAP, [
    flagArg(MEDIA_STRING, 'window', '--a'),
    flagArg(MEDIA_INTEGER, 'benchmark', '--b'),
  ]));

  const refused = args => capIssue(() => validateCapArgs(capWithArgs(VOID_CAP, args)));
  let err = refused([flagArg(MEDIA_STRING, '', '--a')]);
  assert(err.includes('RULE17') && err.includes('has no name'), err);
  for (const bad of ['9lives', 'has space', 'dotted.name', 'a=b', 'true', 'false', 'null', '-lead']) {
    err = refused([flagArg(MEDIA_STRING, bad, '--a')]);
    assert(err.includes('RULE17') && err.includes('not a valid name'), `${bad}: ${err}`);
    assert(!isValidDefinitionName(bad), bad);
  }
  for (const good of ['x', '_x', 'model-spec', 'top_k', 'A1']) {
    validateCapArgs(capWithArgs(VOID_CAP, [flagArg(MEDIA_STRING, good, '--a')]));
    assert(isValidDefinitionName(good), good);
  }
  err = refused([flagArg(MEDIA_STRING, 'same', '--a'), flagArg(MEDIA_INTEGER, 'same', '--b')]);
  assert(err.includes('RULE17') && err.includes("share the name 'same'"), err);
  assert(err.includes(MEDIA_STRING) && err.includes(MEDIA_INTEGER), 'both args are named by URN: ' + err);
  // A name is a string: an argument cannot be made without one.
  assertThrowsMessage(() => new CapArg(MEDIA_STRING, true, []), 'name is a string', 'a name is required');
}

// TEST12707: RULE18 - an argument says what it accepts in one place; and what
// it accepts is not what it is delivered under.
function test12707_rule18AcceptsAndTheTwoUrnsOfAnArgument() {
  const series = 'media:enc=utf8;fmt=json;list;record;time-series';
  const own = 'media:benchmark;enc=utf8;fmt=json;list;record;time-series';
  const declared = new CapArg(own, 'benchmark', true, [new ArgSource({ cli_flag: '--benchmark' })]);
  const benchmark = declared.accepting(series);
  // It accepts a plain series, and is delivered under its own URN: two args
  // accepting one type stay distinct on the wire.
  assertEqual(benchmark.acceptedUrn(), series, 'what it accepts');
  assertEqual(benchmark.streamUrn(), own, 'what it is delivered under');
  assertEqual(declared.accepts, null, 'the arg it was made from is not changed');
  assertEqual(benchmark.name, 'benchmark', 'and keeps its name');
  // It survives the JSON round trip, and is not written when not declared.
  assertEqual(CapArg.fromJSON(JSON.parse(JSON.stringify(benchmark.toJSON()))).accepts, series, 'accepts round-trips');
  assert(!('accepts' in declared.toJSON()), 'accepts is written only when declared');
  assertEqual(benchmark.toJSON().name, 'benchmark', 'the name is written');

  // The main input accepts, and is delivered under, its stdin URN.
  const main = stdinArg('media:enc=utf8;file-path', 'path', series);
  assertEqual(main.acceptedUrn(), series, 'the main input accepts its stdin URN');
  assertEqual(main.streamUrn(), series, 'and is delivered under it');
  // What it is piped is what it accepts, whatever else it says (and saying
  // both is refused, below).
  assertEqual(main.accepting('media:other').acceptedUrn(), series, 'a stdin source is what the arg accepts');

  // An arg with neither accepts its own URN.
  const plain = flagArg(MEDIA_INTEGER, 'window', '--window');
  assertEqual(plain.acceptedUrn(), MEDIA_INTEGER, 'its own URN');
  assertEqual(plain.streamUrn(), MEDIA_INTEGER, 'its own URN');

  const urn = `cap:in="${series}";compare;out="media:record"`;
  validateCapArgs(capWithArgs(urn, [main, benchmark]));

  // `accepts` beside a stdin source says it twice.
  const err = capIssue(() => validateCapArgs(capWithArgs(urn, [main.accepting(series)])));
  assert(err.includes('RULE18') && err.includes('media:enc=utf8;file-path'), err);
}

function capWithOutputs(outSpec, outputs) {
  const cap = new Cap(CapUrn.fromString(`cap:in="media:enc=utf8";test;out="${outSpec}"`), 'Test', ['cmd']);
  cap.setOutputs(outputs);
  return cap;
}

// TEST12708: RULE19, RULE20 - outputs have well-formed, distinct names and
// distinct media URNs, compared as URNs.
function test12708_rule19Rule20OutputNamesAndIdentities() {
  const FIT = 'media:enc=utf8;fmt=json;record;regression';
  const RESIDUALS = 'media:enc=utf8;fmt=json;list;record;residual';
  const fit = () => new CapOutput(FIT, 'fit', 'the fit');
  validateCapOutputs(capWithOutputs(FIT, [fit(), new CapOutput(RESIDUALS, 'residuals', '')]));

  const refused = outputs => capIssue(() => validateCapOutputs(capWithOutputs(FIT, outputs)));
  let err = refused([fit(), new CapOutput(RESIDUALS, '', '')]);
  assert(err.includes('RULE19') && err.includes('has no name'), err);
  err = refused([fit(), new CapOutput(RESIDUALS, 'null', '')]);
  assert(err.includes('RULE19') && err.includes('not a valid name'), err);
  err = refused([fit(), new CapOutput(RESIDUALS, 'fit', '')]);
  assert(err.includes('RULE19') && err.includes("share the name 'fit'"), err);
  // The same URN with its tags in another order is the same output.
  err = refused([fit(), new CapOutput('media:regression;record;fmt=json;enc=utf8', 'again', '')]);
  assert(err.includes('RULE20'), err);
  err = refused([fit(), new CapOutput('not a urn', 'broken', '')]);
  assert(err.includes('RULE20') && err.includes('not a media URN'), err);
}

// TEST12709: RULE21 - exactly one output is the main one, the cap's `out=`;
// a cap whose `out=` is void declares none.
function test12709_rule21ExactlyOneMainOutput() {
  const FIT = 'media:enc=utf8;fmt=json;record;regression';
  let err = capIssue(() => validateCapOutputs(
    capWithOutputs(FIT, [new CapOutput('media:enc=utf8;fmt=json;list;record;residual', 'residuals', '')])
  ));
  assert(err.includes('RULE21') && err.includes('0 outputs'), err);
  assert(capIssue(() => validateCapOutputs(capWithOutputs(FIT, []))).includes('RULE21'), 'no output at all');

  const one = capWithOutputs(FIT, [new CapOutput('media:regression;fmt=json;record;enc=utf8', 'fit', '')]);
  validateCapOutputs(one);  // the main output is found by URN equivalence
  assertEqual(one.mainOutput().name, 'fit', 'the main output');
  assertEqual(one.outputNamed('fit'), one.mainOutput(), 'and it is the one of that name');
  assertEqual(one.outputNamed('other'), null, 'no output of another name');
  assertEqual(one.outputByUrn('not a urn'), null, 'what is no URN identifies no output');
  // The main output is the one `out=` names, wherever it is declared.
  const second = capWithOutputs(FIT, [
    new CapOutput('media:enc=utf8;fmt=json;list;record;residual', 'residuals', ''),
    new CapOutput(FIT, 'fit', ''),
  ]);
  validateCapOutputs(second);
  assertEqual(second.mainOutput().name, 'fit', 'the main output is found by its URN, not its place');

  const empty = capWithOutputs('media:void', []);
  validateCapOutputs(empty);
  assertEqual(empty.mainOutput(), null, 'a void cap has no main output');
  err = capIssue(() => validateCapOutputs(
    capWithOutputs('media:void', [new CapOutput('media:enc=utf8', 'text', '')])
  ));
  assert(err.includes('RULE21') && err.includes('media:void'), err);
}

// TEST12710: RULE22 - only a non-main output of a cap that takes an input
// may carry that input's type.
function test12710_rule22WhatAnOutputCarries() {
  const KEPT = 'media:enc=utf8;kept';
  const dropped = new CapOutput('media:enc=utf8;dropped', 'no', '').asOptional(true).carryingInput();
  assertEqual(dropped.carries, OUTPUT_CARRIES_INPUT, 'it carries the input');
  assertEqual(dropped.optional, true, 'and stays optional');
  // In the other order too: each keeps what the other declared.
  const reversed = new CapOutput('media:enc=utf8;dropped', 'no', '').carryingInput().asOptional(true);
  assertEqual(reversed.carries, OUTPUT_CARRIES_INPUT, 'declared optional, it still carries the input');
  assertEqual(reversed.optional, true, 'and is optional');
  validateCapOutputs(capWithOutputs(KEPT, [new CapOutput(KEPT, 'yes', '').asOptional(true), dropped]));
  // What an output carries and whether it is optional are part of its JSON.
  const written = dropped.toJSON();
  assertEqual(written.carries, 'input', 'carries is written');
  assertEqual(written.optional, true, 'optional is written');
  assertEqual(new CapOutput(KEPT, 'yes', '').toJSON().optional, false, 'optional is written when false too');
  assert(!('carries' in new CapOutput(KEPT, 'yes', '').toJSON()), 'carries is written only when declared');
  const back = CapOutput.fromJSON(JSON.parse(JSON.stringify(written)));
  assertEqual(back.carries, 'input', 'carries round-trips');
  assertEqual(back.optional, true, 'optional round-trips');
  assertThrowsMessage(
    () => CapOutput.fromJSON({ media_urn: KEPT, name: 'yes', output_description: '', carries: 'output' }),
    'carries', 'an output carries its own type or the input'
  );

  let err = capIssue(() => validateCapOutputs(
    capWithOutputs(KEPT, [new CapOutput(KEPT, 'yes', '').carryingInput()])
  ));
  assert(err.includes('RULE22') && err.includes('main output'), err);

  const source = new Cap(CapUrn.fromString('cap:in="media:void";now;out="media:enc=utf8;stamp"'), 'Now', ['now']);
  source.setOutputs([
    new CapOutput('media:enc=utf8;stamp', 'stamp', ''),
    new CapOutput('media:enc=utf8;echo', 'echo', '').carryingInput(),
  ]);
  err = capIssue(() => validateCapOutputs(source));
  assert(err.includes('RULE22') && err.includes('takes none'), err);
}

function convertCap(complete) {
  const cap = new Cap(CapUrn.fromString(test6204_Urn('convert')), 'Convert', ['convert']);
  if (complete) cap.addOutput(new CapOutput(MEDIA_OBJECT, 'record', 'The record'));
  return cap;
}

function manifestWith(groups) {
  return new CapManifest('TestCartridge', '1.0.0', 'release', null, 'Test', groups);
}

// TEST12711: validate() holds every definition in the manifest to the
// definition rules: a cap in any group that breaks one is refused, naming
// the cap and the rule. Identity alone being present is not enough.
function test12711_validateRefusesAnInvalidDefinition() {
  const withCap = cap => manifestWith([
    new CapGroup('default', [identityCap()]),
    new CapGroup('second', [cap]),
  ]);
  withCap(convertCap(true)).validate();

  // No output although `out=` is not void.
  assertThrowsMessage(() => withCap(convertCap(false)).validate(), 'RULE21', 'a cap without its output');
  assertThrowsMessage(() => withCap(convertCap(false)).validate(), 'convert', 'the cap is named');

  // Two arguments under one name.
  const twins = convertCap(true);
  twins.addArg(flagArg('media:enc=utf8', 'same', '--a'));
  twins.addArg(flagArg('media:integer', 'same', '--b'));
  assertThrowsMessage(() => withCap(twins).validate(), 'RULE17', 'two arguments under one name');

  // A manifest of valid definitions that lacks identity is refused too.
  assertThrowsMessage(
    () => manifestWith([new CapGroup('default', [convertCap(true)])]).validate(),
    'CAP_IDENTITY', 'identity is required'
  );
}

// TEST7195: validate() recognises the identity cap by equivalence: a wider
// pattern the identity refines (`cap:?effect`) is not the identity, and the
// identity spelled with its directions written out is.
function test7195_validateRecognisesIdentityByEquivalence() {
  const wide = new Cap(CapUrn.fromString('cap:?effect'), 'Any effect', ['any-effect']);
  assertThrowsMessage(
    () => manifestWith([new CapGroup('default', [wide, convertCap(true)])]).validate(),
    'CAP_IDENTITY', 'a wider pattern is not the identity'
  );

  const spelled = identityCap();
  spelled.urn = CapUrn.fromString('cap:effect=none;in=media:;out=media:');
  manifestWith([new CapGroup('default', [spelled, convertCap(true)])]).validate();
}

// TEST12712: the host holds the definitions a cartridge advertises to the
// definition rules. A manifest that parses, declares identity, and carries a
// cap that breaks a rule is refused, naming the cap and the rule — the host
// does not route by a definition nobody checked.
function test12712_advertisedCapGroupsRejectAnInvalidDefinition() {
  const identity = identityCap().toJSON();
  const manifestJson = cap => JSON.stringify({
    name: 'Test', version: '1.0', channel: 'release', registry_url: null, description: 'Test',
    cap_groups: [{ name: 'default', caps: [identity, cap], adapter_urns: [] }],
  });
  const urn = 'cap:in="media:enc=utf8";compare;out="media:record"';
  const arg = (media, name, source) => ({ media_urn: media, name, required: true, sources: [source] });
  const output = { media_urn: 'media:record', name: 'result', output_description: 'The result' };

  const good = {
    urn, title: 'Compare', aliases: ['compare'],
    args: [arg('media:enc=utf8', 'left', { stdin: 'media:enc=utf8' })],
    outputs: [output],
  };
  const groups = advertisedCapGroups(manifestJson(good));
  assertEqual(groups[0].caps.length, 2, 'a complete definition is accepted');
  // The same manifest as bytes.
  assertEqual(advertisedCapGroups(new TextEncoder().encode(manifestJson(good)))[0].caps.length, 2, 'bytes are read too');

  const refused = cap => {
    let error = null;
    try { advertisedCapGroups(manifestJson(cap)); } catch (e) { error = e; }
    assert(error instanceof ManifestLoadError, 'an invalid definition must be rejected: ' + (error && error.message));
    assert(error.unparseable === false, 'it parsed: what it carries is invalid');
    assert(error.message.includes('compare'), 'the cap is named: ' + error.message);
    return error.message;
  };
  // Two arguments claim the main input.
  let text = refused({
    urn, title: 'Compare', aliases: ['compare'],
    args: [
      arg('media:enc=utf8', 'left', { stdin: 'media:enc=utf8' }),
      arg('media:enc=utf8;other', 'right', { stdin: 'media:enc=utf8' }),
    ],
    outputs: [output],
  });
  assert(text.includes('RULE3'), text);
  // The output the cap URN states is not declared.
  text = refused({
    urn, title: 'Compare', aliases: ['compare'],
    args: [arg('media:enc=utf8', 'left', { stdin: 'media:enc=utf8' })],
  });
  assert(text.includes('RULE21'), text);
}

// TEST12713: every definition this library builds in passes the rules it
// holds everyone else's definitions to.
function test12713_builtInDefinitionsPassTheDefinitionRules() {
  const identity = identityCap();
  validateCapDefinition(identity);
  // Identity's `out=` is not void, so it declares its one output.
  assertEqual(identity.mainOutput().getName(), 'output', 'identity declares its output');
  assertEqual(identity.argNamed('input').getName(), 'input', 'and its input');
  assertEqual(identity.argNamed('output'), null, 'an output is no argument');
  assertEqual(JSON.stringify(identity.aliases), '["identity"]', 'under the alias every implementation gives it');
  assert(identity.urn.isEquivalent(CapUrn.fromString(CAP_IDENTITY)), 'it is the identity cap');
}

// TEST12717: a manifest read from another program's bytes is parsed and
// held to the definition rules in one step, and the two refusals are told
// apart: bytes that are no manifest, and a manifest with a definition that
// breaks a rule.
function test12717_anAdvertisedManifestIsParsedAndChecked() {
  const bytesOf = cap => new TextEncoder().encode(JSON.stringify(
    manifestWith([new CapGroup('default', [identityCap(), cap])]).toJSON()
  ));

  const taken = CapManifest.fromAdvertised(bytesOf(convertCap(true)));
  assertEqual(taken.allCaps().length, 2, 'both caps are taken');
  const record = taken.allCaps()[1].outputNamed('record');
  assert(record instanceof CapOutput, 'the output is read as an output');
  assertEqual(record.media_urn, MEDIA_OBJECT, 'with its media URN');

  const load = fn => {
    try { fn(); } catch (e) {
      assert(e instanceof ManifestLoadError, 'a ManifestLoadError: ' + e.message);
      return e;
    }
    throw new Error('Assertion failed: the manifest must be refused');
  };
  const invalid = load(() => CapManifest.fromAdvertised(bytesOf(convertCap(false))));
  assertEqual(invalid.unparseable, false, 'it parsed: what it carries is invalid');
  assert(invalid.reason.includes('RULE21') && invalid.reason.includes('convert'), invalid.reason);
  assert(invalid.message.includes('invalid cap definition'), invalid.message);

  for (const notAManifest of ['{not json', '[]', '{"name":"x"}', new Uint8Array([0xff, 0xfe])]) {
    const unparseable = load(() => CapManifest.fromAdvertised(notAManifest));
    assertEqual(unparseable.unparseable, true, 'bytes that are no manifest');
    assert(unparseable.message.includes('not a manifest'), unparseable.message);
  }
  // JSON that is no object is said to be that, not reported by a field.
  for (const notAnObject of ['[]', 'null', '7', '"manifest"']) {
    const refused = load(() => CapManifest.fromAdvertised(notAnObject));
    assert(refused.unparseable && refused.reason.includes('must be a JSON object'), `${notAnObject}: ${refused.reason}`);
  }
}

// TEST567: N/A for JS (conforms_to_str/accepts_str not in JS CapUrn)

// ============================================================================
// cap_urn.rs: TEST639-TEST653 (Cap URN wildcard tests)
// ============================================================================

// TEST6201: cap: (empty) is the illegal bare top form
function test6201_emptyCapIsIllegal() {
  assertThrows(
    () => CapUrn.fromString('cap:'),
    ErrorCodes.ILLEGAL_DECLARATION,
    'Empty cap must be rejected as inadmissible'
  );
}

// TEST640: cap:in defaults to the same illegal bare top form
function test640_inOnlyIsIllegal() {
  assertThrows(
    () => CapUrn.fromString('cap:in'),
    ErrorCodes.ILLEGAL_DECLARATION,
    'Bare in must be rejected as inadmissible'
  );
}

// TEST641: cap:out defaults to the same illegal bare top form
function test641_outOnlyIsIllegal() {
  assertThrows(
    () => CapUrn.fromString('cap:out'),
    ErrorCodes.ILLEGAL_DECLARATION,
    'Bare out must be rejected as inadmissible'
  );
}

// TEST642: cap:in;out becomes the same illegal bare top form
function test642_inOutWithoutValuesAreIllegal() {
  assertThrows(
    () => CapUrn.fromString('cap:in;out'),
    ErrorCodes.ILLEGAL_DECLARATION,
    'Bare in/out must be rejected as inadmissible'
  );
}

// TEST643: cap:in=*;out=* is the same illegal bare top form
function test643_explicitAsteriskIsIllegal() {
  assertThrows(
    () => CapUrn.fromString('cap:in=*;out=*'),
    ErrorCodes.ILLEGAL_DECLARATION,
    'Explicit wildcard top-to-top must be rejected as inadmissible'
  );
}

// TEST644: cap:in=media:;out=* is the same illegal bare top form
function test644_specificInWildcardOutIsIllegal() {
  assertThrows(
    () => CapUrn.fromString('cap:in=media:;out=*'),
    ErrorCodes.ILLEGAL_DECLARATION,
    'Top-to-top declared form must be rejected as inadmissible'
  );
}

// TEST645: cap:in=*;out=media:text has wildcard in, specific out
function test645_wildcardInSpecificOut() {
  const cap = CapUrn.fromString('cap:in=*;out=media:text');
  assertEqual(cap.getInSpec(), 'media:', 'Wildcard in should normalize to media:');
  assertEqual(cap.getOutSpec(), 'media:text', 'Should have specific out');
}

// TEST646: cap:in=foo fails (invalid media URN)
function test646_invalidInSpecFails() {
  assertThrows(
    () => CapUrn.fromString('cap:in=foo;out=media:'),
    ErrorCodes.INVALID_IN_SPEC,
    'Invalid in spec should fail hard'
  );
}

// TEST647: cap:in=media:;out=bar fails (invalid media URN)
function test647_invalidOutSpecFails() {
  assertThrows(
    () => CapUrn.fromString('cap:in=media:;out=bar'),
    ErrorCodes.INVALID_OUT_SPEC,
    'Invalid out spec should fail hard'
  );
}

// TEST648: An open pattern fits specific caps; fitting is not serving
//
// `cap:raw` as a pattern leaves both sides open, so it fits a cap that gives
// text and one that takes text. Whether `cap:raw`, as a CANDIDATE, serves a
// request that needs text out is a different question with a different answer:
// a `media:` output guarantees nothing.
function test648_wildcardAcceptsSpecific() {
  const wildcard = CapUrn.fromString('cap:in=*;out=*;raw');
  const specific = CapUrn.fromString('cap:in="media:";out="media:text";raw');

  assert(wildcard.accepts(specific), 'an open pattern fits a cap that gives text');
  assert(specific.conformsTo(wildcard), 'the same, asked from the cap\'s side');
  assert(!wildcard.isDispatchable(specific), 'a media:-output candidate does not serve a request that needs text');
  assert(!specific.accepts(wildcard), 'a pattern asking for text out does not fit a cap whose declared output names no tag: it gives a thing with none');
  const specificIn = CapUrn.fromString('cap:in="media:text";out=*;raw');
  assert(wildcard.accepts(specificIn), 'an open pattern fits a cap that takes text');
  assert(specificIn.conformsTo(wildcard));
}

// TEST825: a call always says what it sends: one that sends media: sends
// anything, and only a candidate that takes anything serves it
//
// A call that did not say what it sent was routed to a candidate that might not
// take it (capdag/formal, serves_needs_what_is_sent). An unknown input is a
// search's (CapQuery.producing), never a call's. The test is kept so this path
// is not taken again.
function test825_dispatchRequestUnconstrainedInput() {
  const pdfOnly = CapUrn.fromString('cap:in="media:document;ext=pdf";analyze;out="media:enc=utf8;record"');
  const acceptsAnything = CapUrn.fromString('cap:in="media:";analyze;out="media:enc=utf8;record"');
  const request = CapUrn.fromString('cap:in="media:";analyze;out="media:enc=utf8;record"');
  assert(!pdfOnly.isDispatchable(request), 'the call sends anything: a PDF-only candidate does not take it');
  assert(acceptsAnything.isDispatchable(request));
  // A request that DOES say what it sends is held to it.
  const pngRequest = CapUrn.fromString('cap:in="media:ext=png";analyze;out="media:enc=utf8;record"');
  assert(!pdfOnly.isDispatchable(pngRequest));
  assert(acceptsAnything.isDispatchable(pngRequest));
  assert(!pdfOnly.isEquivalent(request), 'serving a request is not being it');
}

// TEST12368: "what gives me this, whatever it takes?" and "what can this
// become?" are questions with a side unknown, and each cap answers with a grade.
//
// No cap URN can ask them: `media:` on a side is the type "anything", so a
// request spelled that way asked for a cap that takes everything, and found
// none. The unknown side asks nothing; the stated side is held to.
function test12368_aQuestionMayLeaveASideUnknown() {
  const pages = CapUrn.fromString('cap:disbind;in="media:document;ext=pdf";out="media:enc=utf8;ext=txt;text=prose"');
  const toJpeg = CapUrn.fromString('cap:convert-image;in="media:ext=png;image";out="media:ext=jpeg;image"');
  const someImage = CapUrn.fromString('cap:render;in="media:document;ext=pdf";out="media:ext;image"');
  const passesThrough = CapUrn.fromString('cap:decimate-sequence;effect=none');

  const wantsJpeg = CapQuery.producing(MediaUrn.fromString('media:ext=jpeg;image'));
  assertEqual(wantsJpeg.grade(toJpeg), MatchGrade.EXACT);
  assert(wantsJpeg.admits(toJpeg), 'whatever it takes: a png here');
  // An image file of some type is not a jpeg, and not excluded: possible,
  // never routed on.
  assertEqual(wantsJpeg.grade(someImage), MatchGrade.POSSIBLE);
  assert(!wantsJpeg.admits(someImage) && wantsJpeg.mayAdmit(someImage));
  assertEqual(wantsJpeg.grade(pages), MatchGrade.NONE);
  // A declared output says what the cap gives: one giving media:image gives an
  // image with no file type, never a jpeg.
  const bareImage = CapUrn.fromString('cap:render;in="media:document;ext=pdf";out="media:image"');
  assertEqual(wantsJpeg.grade(bareImage), MatchGrade.NONE);

  // Asked for any image, a jpeg is guaranteed to be one, not exactly it.
  const wantsImage = CapQuery.producing(MediaUrn.fromString('media:image'));
  assertEqual(wantsImage.grade(toJpeg), MatchGrade.GUARANTEED);
  assertEqual(wantsImage.grade(someImage), MatchGrade.GUARANTEED);
  assertEqual(wantsImage.grade(bareImage), MatchGrade.EXACT);
  assertEqual(CapQuery.producing(MediaUrn.fromString('media:ext;image')).grade(someImage), MatchGrade.EXACT);
  // A cap that gives what it is sent, asked for an image whatever it takes,
  // gives whatever it takes — not only images.
  assert(!wantsImage.admits(passesThrough));
  const wantsPdf = CapQuery.producing(MediaUrn.fromString('media:document;ext=pdf'));
  assert(!wantsPdf.admits(passesThrough));
  assertEqual(wantsPdf.grade(passesThrough), MatchGrade.POSSIBLE);

  // What can a pdf become? Whatever takes a pdf — or takes anything.
  const hasPdf = CapQuery.consuming(MediaUrn.fromString('media:document;ext=pdf'));
  assert(hasPdf.admits(pages) && hasPdf.admits(someImage));
  assert(hasPdf.admits(passesThrough), 'it takes anything, a pdf included');
  assert(!hasPdf.admits(toJpeg), 'a png converter does not take a pdf');
  assertEqual(hasPdf.grade(toJpeg), MatchGrade.NONE);

  // Both sides stated is the typed call.
  const pdfToImage = CapQuery.between(MediaUrn.fromString('media:document;ext=pdf'), MediaUrn.fromString('media:image'));
  assert(pdfToImage.admits(someImage));
  assert(!pdfToImage.admits(pages) && !pdfToImage.admits(toJpeg));
}

// TEST12369: the cap-tags a query asks for are matched against the tags the
// cap HAS — a cap's own list is complete.
//
// So asking that a tag be absent selects the caps that do not carry it, which
// no cap needs to declare; and a cap may carry tags nobody asked about.
function test12369_aQuerysTagsAreAskedOfTheTagsACapHas() {
  const toJpeg = CapUrn.fromString('cap:convert-image;in="media:ext=png;image";out="media:ext=jpeg;image"');
  const someImage = CapUrn.fromString('cap:render;in="media:document;ext=pdf";out="media:ext;image"');
  const anyImage = MediaUrn.fromString('media:image');

  const converters = CapQuery.producing(anyImage, { 'convert-image': Constraint.present() });
  assert(converters.admits(toJpeg));
  assert(!converters.admits(someImage), 'it renders; it is not tagged convert-image');

  const notConverters = CapQuery.producing(anyImage, { 'convert-image': Constraint.absent() });
  assert(notConverters.admits(someImage), 'it does not have the tag');
  assert(!notConverters.admits(toJpeg), 'it has it');
  assertEqual(notConverters.grade(toJpeg), MatchGrade.NONE);

  // The same holds of a call: `!x` is served by a cap silent on x.
  const call = CapUrn.fromString('cap:!convert-image;in="media:ext=png;image";out="media:ext;image"');
  const rendersPng = CapUrn.fromString('cap:render;in="media:ext=png;image";out="media:ext;image"');
  assert(rendersPng.isDispatchable(call));
  assert(!toJpeg.isDispatchable(call), 'it takes a png and gives an image file, and is tagged convert-image');
  assertEqual(CapQuery.fromCall(call).grade(rendersPng), MatchGrade.EXACT);
}

// TEST649: Specificity - wildcard has 0, specific has tag count
function test649_specificityScoring() {
  const wildcard = CapUrn.fromString('cap:in=*;out=*;raw');
  const specific = CapUrn.fromString('cap:in="media:";out="media:text";raw');

  assertEqual(wildcard.specificity(), 2, 'Marker-only wildcard cap should have y-axis specificity only');
  assert(specific.specificity() > 0, 'Specific cap should have non-zero specificity');
}

// TEST650: cap:in=media:;out=media:;test preserves other tags
function test650_wildcardPreserveOtherTags() {
  const cap = CapUrn.fromString('cap:in=media:;out=media:;test');
  assertEqual(cap.getInSpec(), 'media:', 'in spec should remain media:');
  assertEqual(cap.getOutSpec(), 'media:', 'out spec should remain media:');
  assertEqual(cap.getEffect(), CapEffect.DECLARED, 'missing effect should default to declared');
  assert(cap.hasMarkerTag('test'), 'marker tag should be preserved');
}

// TEST6620: Generic top-to-top spellings are all rejected.
function test6620_wildcardGenericFormsRejected() {
  const forms = [
    'cap:',
    'cap:in;out',
    'cap:in=*;out=*',
    'cap:in=media:;out=media:',
    'cap:in;out=media:',
    'cap:in=*;out=media:',
    'cap:in=media:;out',
    'cap:in=media:;out=*',
  ];
  for (const form of forms) {
    assertThrows(
      () => CapUrn.fromString(form),
      ErrorCodes.ILLEGAL_DECLARATION,
      `${form} must be rejected as inadmissible`
    );
  }
}

// TEST6621: CAP_IDENTITY constant names the true identity cap, not bare cap:
function test6621_capIdentityConstantWorks() {
  const identity = CapUrn.fromString(CAP_IDENTITY);
  assertEqual(identity.toString(), 'cap:effect=none', 'CAP_IDENTITY must be explicit effect=none');
  assertEqual(identity.kind(), CapKind.IDENTITY, 'CAP_IDENTITY must classify as identity');

  const longForm = CapUrn.fromString('cap:in=media:;out=media:;effect=none');
  assert(identity.accepts(longForm), 'identity should accept its long form');
  assert(longForm.accepts(identity), 'long form should accept canonical identity');

  assertThrows(
    () => CapUrn.fromString('cap:'),
    ErrorCodes.ILLEGAL_DECLARATION,
    'bare cap must be rejected as inadmissible'
  );
}

// TEST653: invalid effect=none declarations fail at construction
function test653_invalidEffectNoneDeclarationRejected() {
  assertThrows(
    () => CapUrn.fromString('cap:in="media:document;ext=pdf";effect=none;out="media:enc=utf8"'),
    ErrorCodes.ILLEGAL_DECLARATION,
    'invalid effect=none declaration must fail at construction'
  );
}

// TEST125: effect=none preserves runtime media identity
function test125_effectNonePreservesRuntimeMedia() {
  const decimate = CapUrn.fromString('cap:decimate-sequence;effect=none');
  const png = MediaUrn.fromString('media:ext=png;image');
  const pdf = MediaUrn.fromString('media:document;ext=pdf');
  assertEqual(decimate.inferRuntimeOutputMedia(png).toString(), png.toString(), 'effect=none should preserve png');
  assertEqual(decimate.inferRuntimeOutputMedia(pdf).toString(), pdf.toString(), 'effect=none should preserve pdf');
}

// TEST126: default effect=declared uses the declared output
function test126_effectDeclaredUsesDeclaredOutput() {
  const resize = CapUrn.fromString('cap:in=media:image;out=media:image;resize');
  const png = MediaUrn.fromString('media:ext=png;image;width=4000');
  assertEqual(
    resize.inferRuntimeOutputMedia(png).toString(),
    'media:image',
    'default declared effect should collapse to declared output'
  );
}

// TEST127: invalid effect=none declarations fail hard
function test127_invalidEffectNoneFailsHard() {
  assertThrows(
    () => CapUrn.fromString('cap:in="media:document;ext=pdf";effect=none;out="media:enc=utf8"'),
    ErrorCodes.ILLEGAL_DECLARATION,
    'invalid effect=none declaration must fail at construction'
  );
}

// TEST8121: isConformantRuntimeOutput — effect=declared holds an emission to
// the declared output read complete: what it does not mention, the cap does
// not give
function test8121_effectConformanceDeclaredOutputIsComplete() {
  const cap = CapUrn.fromString('cap:extract;in="media:document;ext=pdf";out="media:record"');
  const input = MediaUrn.fromString('media:document;ext=pdf');

  assert(
    cap.isConformantRuntimeOutput(input, MediaUrn.fromString('media:record')),
    'emitting exactly the declared out is conformant'
  );
  assert(
    !cap.isConformantRuntimeOutput(input, MediaUrn.fromString('media:enc=utf8;fmt=json;record')),
    'an emission saying more than the declared out is not what the cap gives'
  );
  assert(
    !cap.isConformantRuntimeOutput(input, MediaUrn.fromString('media:')),
    'a more generic emission than the declared out is a violation'
  );
  assert(
    !cap.isConformantRuntimeOutput(input, MediaUrn.fromString('media:ext=png;image')),
    'an unrelated emission is a violation'
  );
}

// TEST8122: isConformantRuntimeOutput — effect=none requires the emission
// to be tag-equivalent to the runtime input; MORE specific is still a lie
function test8122_effectConformanceNoneRequiresEquivalence() {
  const cap = CapUrn.fromString('cap:decimate-sequence;effect=none');
  const input = MediaUrn.fromString('media:ext=png;image');

  assert(
    cap.isConformantRuntimeOutput(input, input),
    'emitting exactly the runtime input type is conformant'
  );
  assert(
    !cap.isConformantRuntimeOutput(input, MediaUrn.fromString('media:ext=png;image;width=64')),
    'effect=none promises the output type IS the input type; more specific is a lie'
  );
  assert(
    !cap.isConformantRuntimeOutput(input, MediaUrn.fromString('media:image')),
    'a more generic emission is a violation'
  );

  const strict = CapUrn.fromString('cap:effect=none;in="media:image";out="media:image"');
  const nonImage = MediaUrn.fromString('media:document;ext=pdf');
  assertThrows(
    () => strict.isConformantRuntimeOutput(nonImage, nonImage),
    ErrorCodes.INVALID_EFFECT_APPLICATION,
    'a nonconforming runtime input is an upstream contract break, surfaced as an error'
  );
}

// TEST8123: isConformantRuntimeOutput — effect=patch requires exactly the
// delta-patched input type
function test8123_effectConformancePatchRequiresPatchedInput() {
  const cap = CapUrn.fromString(
    'cap:convert;effect=patch;in="media:ext=jpeg;image";out="media:ext=png;image"'
  );
  const input = MediaUrn.fromString('media:ext=jpeg;image;width=64');

  assert(
    cap.isConformantRuntimeOutput(input, MediaUrn.fromString('media:ext=png;image;width=64')),
    'the delta-patched input type (preserved tags intact) is conformant'
  );
  assert(
    !cap.isConformantRuntimeOutput(input, MediaUrn.fromString('media:ext=png;image')),
    'dropping the preserved width tag violates the patch promise'
  );
  assert(
    !cap.isConformantRuntimeOutput(input, input),
    'emitting the unpatched input type is a violation'
  );
}

// TEST7213: a declared output says what the cap gives, read complete: a cap
// declaring out=media: gives a thing with no tags, so it serves no call that
// needs some ext and could not; an effect=none cap gives what it is sent, so it
// could
function test7213_declaredOutputIsReadCompleteInDispatch() {
  const declared = CapUrn.fromString('cap:op=a');
  const call = CapUrn.fromString('cap:op=a;out="media:ext"');
  assert(!declared.isDispatchable(call), 'a thing with no tags has no ext');
  assert(!declared.mayDispatch(call), 'and could not');

  const passesThrough = CapUrn.fromString('cap:effect=none;op=a');
  const anyEffect = CapUrn.fromString('cap:?effect;op=a;out="media:ext"');
  assert(!passesThrough.isDispatchable(anyEffect), 'it is sent anything');
  assert(passesThrough.mayDispatch(anyEffect), 'what it is sent may have an ext');
}

// TEST7214: what a cap gives is what its effect makes of what the call sends:
// the identity gives what it is sent, a patch converter keeps the shape it is
// sent, and an identity on pdfs cannot give a png
function test7214_dispatchComparesWhatTheCapGivesForWhatIsSent() {
  const identity = CapUrn.fromString('cap:effect=none;op=a');
  assert(identity.isDispatchable(CapUrn.fromString('cap:effect=none;in="media:ext";op=a;out="media:ext"')));

  const jsonToYaml = CapUrn.fromString('cap:effect=patch;in="media:enc=utf8;fmt=json";op=a;out="media:enc=utf8;fmt=yaml"');
  const listCall = CapUrn.fromString('cap:effect=patch;in="media:enc=utf8;fmt=json;list";op=a;out="media:enc=utf8;fmt=yaml;list"');
  assert(jsonToYaml.isDispatchable(listCall), 'a list converted is a list');

  const pdfIdentity = CapUrn.fromString('cap:effect=none;in="media:ext=pdf";op=a');
  const pngCall = CapUrn.fromString('cap:?effect;in="media:ext";op=a;out="media:ext=png"');
  assert(!pdfIdentity.mayDispatch(pngCall), 'what it gives is a pdf');
}

// TEST7215: a pattern over caps fits a cap when everything the cap gives is of
// the type the pattern's output names; a pattern that names no output asks
// nothing of it
//
// It is kept so this path is not taken again: the old rule asked a cap's output
// to cover the pattern's, and skipped a pattern's `media:` output. It accepted a
// cap that gives nothing named for a pattern asking for pdfs, refused one that
// gives pdf documents, and was not transitive (capdag/formal, fits_asks_what_the_cap_gives).
function test7215_aPatternFitsWhatACapGives() {
  const givesPdf = CapUrn.fromString('cap:op=a;out="media:ext=pdf"');
  const givesPdfDocument = CapUrn.fromString('cap:op=a;out="media:document;ext=pdf"');
  const givesAnything = CapUrn.fromString('cap:op=a');

  const wantsPdf = CapUrn.fromString('cap:op=a;out="media:ext=pdf"');
  assert(wantsPdf.accepts(givesPdf), 'a pdf is a pdf');
  assert(wantsPdf.accepts(givesPdfDocument), 'a pdf document is a pdf');
  assert(!wantsPdf.accepts(givesAnything), 'a thing with no tags is no pdf');

  const any = CapUrn.fromString('cap:op=a');
  for (const cap of [givesPdf, givesPdfDocument, givesAnything]) {
    assert(any.accepts(cap), cap.toString());
  }
}

// TEST7243: every format conversion's URN is its published cap's: the JSON<->YAML
// patches carry the json-to-yaml and yaml-to-json markers their caps carry, so a
// request for either names a cap that the path's URN serves
function test7243_formatConversionUrnsAreThePublishedCaps() {
  const published = [
    'cap:convert-format;effect=patch;in="media:enc=utf8;fmt=json";json-to-yaml;out="media:enc=utf8;!ext;fmt=yaml"',
    'cap:convert-format;effect=patch;in="media:enc=utf8;fmt=yaml";out="media:enc=utf8;!ext;fmt=json";yaml-to-json',
    'cap:convert-format;in="media:enc=utf8;fmt=json;list;record";out="media:enc=utf8;fmt=csv;list;record"',
    'cap:convert-format;in="media:enc=utf8;fmt=csv;list;record";out="media:enc=utf8;fmt=json;list;record"',
    'cap:convert-format;in="media:enc=utf8;fmt=yaml;list;record";out="media:enc=utf8;fmt=csv;list;record"',
    'cap:convert-format;in="media:enc=utf8;fmt=csv;list;record";out="media:enc=utf8;fmt=yaml;list;record"',
    'cap:convert-format;in="media:enc=utf8;list";out="media:enc=utf8;fmt=json;list"',
    'cap:convert-format;in="media:enc=utf8;fmt=json;list";out="media:enc=utf8;list"',
    'cap:convert-format;in="media:enc=utf8;list";out="media:enc=utf8;fmt=yaml;list"',
    'cap:convert-format;in="media:enc=utf8;fmt=yaml;list";out="media:enc=utf8;list"',
    'cap:convert-format;in="media:enc=utf8;list";out="media:enc=utf8;fmt=csv;list;record"',
    'cap:convert-format;in="media:enc=utf8;fmt=csv;list;record";out="media:enc=utf8;list"',
  ];
  const paths = allFormatConversionPaths();
  assertEqual(paths.length, published.length, 'one path per published conversion');
  paths.forEach((path, i) => {
    const urn = formatConversionUrn(path);
    assert(urn.isEquivalent(CapUrn.fromString(published[i])), `${urn} is not the published ${published[i]}`);
  });
}

// TEST128: omitted effect means declared; unconstrained effect must be explicit
function test128_effectDispatchRequiresExplicitWildcard() {
  const noneCandidate = CapUrn.fromString('cap:effect=none');
  const declaredRequest = CapUrn.fromString('cap:raw');
  const anyRequest = CapUrn.fromString('cap:?effect');
  assert(!noneCandidate.isDispatchable(declaredRequest), 'effect=none should not silently satisfy declared request');
  assert(noneCandidate.isDispatchable(anyRequest), 'explicit ?effect should accept any candidate effect');
}

// ============================================================================
// The URN predicates machine notation is read with. The notation itself is
// tested in machine.test.js.
// ============================================================================

// --- CapUrn.isEquivalent/isComparable tests ---

function test6444_Machine_capUrnIsEquivalent() {
  const a = CapUrn.fromString('cap:in="media:document;ext=pdf";extract;out="media:enc=utf8;ext=txt;text=prose"');
  const b = CapUrn.fromString('cap:in="media:document;ext=pdf";extract;out="media:enc=utf8;ext=txt;text=prose"');
  assert(a.isEquivalent(b), 'Same cap URNs should be equivalent');
  const c = CapUrn.fromString('cap:in="media:document;ext=pdf";summarize;out="media:enc=utf8;ext=txt;text=prose"');
  assert(!a.isEquivalent(c), 'Different cap URNs should not be equivalent');
}

// TEST6446: Machine cap urn is comparable
function test6446_Machine_capUrnIsComparable() {
  const general = CapUrn.fromString('cap:in="media:document;ext=pdf";out="media:enc=utf8;ext=txt;text=prose"');
  const specific = CapUrn.fromString('cap:in="media:document;ext=pdf";extract;out="media:enc=utf8;ext=txt;text=prose"');
  assert(general.isComparable(specific), 'General should be comparable to specific');
  assert(specific.isComparable(general), 'isComparable should be symmetric');
}

// TEST6448: Machine cap urn in media urn
function test6448_Machine_capUrnInMediaUrn() {
  const cap = CapUrn.fromString('cap:in="media:document;ext=pdf";extract;out="media:enc=utf8;ext=txt;text=prose"');
  const inUrn = cap.inMediaUrn();
  assert(inUrn instanceof MediaUrn, 'inMediaUrn should return MediaUrn');
  assert(inUrn.isEquivalent(MediaUrn.fromString('media:document;ext=pdf')), 'inMediaUrn should be media:document;ext=pdf');
}

// TEST6449: Machine cap urn out media urn
function test6449_Machine_capUrnOutMediaUrn() {
  const cap = CapUrn.fromString('cap:in="media:document;ext=pdf";extract;out="media:enc=utf8;ext=txt;text=prose"');
  const outUrn = cap.outMediaUrn();
  assert(outUrn instanceof MediaUrn, 'outMediaUrn should return MediaUrn');
  assert(outUrn.isEquivalent(MediaUrn.fromString('media:enc=utf8;ext=txt;text=prose')), 'outMediaUrn should be media:enc=utf8;ext=txt;text=prose');
}

// --- MediaUrn.isEquivalent/isComparable tests ---

function test6450_Machine_mediaUrnIsEquivalent() {
  const a = MediaUrn.fromString('media:document;ext=pdf');
  const b = MediaUrn.fromString('media:document;ext=pdf');
  assert(a.isEquivalent(b), 'Same media URNs should be equivalent');
  const c = MediaUrn.fromString('media:enc=utf8;ext=txt;text=prose');
  assert(!a.isEquivalent(c), 'Different media URNs should not be equivalent');
}

// TEST6451: Machine media urn is comparable
function test6451_Machine_mediaUrnIsComparable() {
  const general = MediaUrn.fromString('media:enc=utf8');
  const specific = MediaUrn.fromString('media:enc=utf8;ext=txt;text=prose');
  assert(general.isComparable(specific), 'General should be comparable to specific');
  assert(specific.isComparable(general), 'isComparable should be symmetric');
  const unrelated = MediaUrn.fromString('media:document;ext=pdf');
  assert(!general.isComparable(unrelated), 'Unrelated should not be comparable');
}

// ============================================================================
// The fabric registry client: one manifest, definitions at their versioned
// addresses, each checked where it is read.
// ============================================================================

const REGISTRY = 'https://fabric.example';
const PDF = 'media:document;ext=pdf';
const TEXT = 'media:enc=utf8;ext=txt;text=prose';
const PAGES = 'media:integer;max-pages';
const WHOLE = 'media:integer';
const COUNT = 'media:integer;page-count';
const EXTRACT_URN = CapUrn.fromString(`cap:in="${PDF}";extract;out="${TEXT}"`).toString();

async function sha256OfText(text) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
}

/** The published JSON of the extract cap: a main input, a constant-able page limit, one output. */
function extractDefinitionJSON(version = 3) {
  return {
    urn: EXTRACT_URN, title: 'Extract Text', aliases: ['extract'], version,
    args: [
      { media_urn: PDF, name: 'document', required: true, sources: [{ stdin: PDF }] },
      { media_urn: PAGES, name: 'max_pages', required: false, sources: [{ cli_flag: '--max-pages' }], accepts: WHOLE },
    ],
    outputs: [
      { media_urn: TEXT, name: 'text', output_description: 'The text' },
      { media_urn: COUNT, name: 'pages', output_description: 'How many pages were read' },
    ],
  };
}

const mediaJSON = (urn, title, version, extra = {}) =>
  Object.assign({ urn: MediaUrn.fromString(urn).toString(), media_type: 'application/json', title, version }, extra);

/** The published JSON of a dim: each value contributes the tag `<dim>=<value>`. */
const dimJSON = (name, version, values) => ({
  name, version, title: `Title of ${name}`, documentation: `## ${name}\nWhat ${name} is.`,
  values: values.map(v => ({ name: v, title: v.toUpperCase(), tags: [{ key: name, value: v }], documentation: `The ${v} value.` })),
});

/**
 * A registry in memory, served at the locations its charter states, with
 * every URL asked for recorded. `change` edits the objects before serving;
 * `goOffline` makes every later fetch fail as an unreachable registry does.
 */
async function fakeRegistry(change = () => {}) {
  const objects = new Map();
  const put = async (section, name, version, body) =>
    objects.set(`${REGISTRY}/defs/${section}/${await sha256OfText(name)}/v${version}.json`, body);
  const manifest = {
    version: 8, previous: 7,
    caps: { [EXTRACT_URN]: 3 },
    media: { [MediaUrn.fromString(PDF).toString()]: 1, [MediaUrn.fromString(TEXT).toString()]: 2, [MediaUrn.fromString(PAGES).toString()]: 1, [WHOLE]: 1, [MediaUrn.fromString(COUNT).toString()]: 1 },
    aliases: { extract: 1 },
    dims: { language: 1, medium: 2 },
  };
  const served = { manifest, cap: extractDefinitionJSON(), media: {
    [PDF]: mediaJSON(PDF, 'PDF', 1),
    [TEXT]: mediaJSON(TEXT, 'Plain Text', 2),
    [PAGES]: mediaJSON(PAGES, 'Page Limit', 1, { validation: { min: 1 }, schema: { type: 'integer' } }),
    [WHOLE]: mediaJSON(WHOLE, 'Whole Number', 1),
    [COUNT]: mediaJSON(COUNT, 'Page Count', 1),
  }, alias: { name: 'extract', target: EXTRACT_URN, version: 1 }, dims: {
    language: dimJSON('language', 1, ['en', 'es']),
    medium: dimJSON('medium', 2, ['document', 'text']),
  } };
  change(served);
  // The charter places manifests and definitions where no URL convention
  // would: every address the client asks for is the charter's.
  objects.set(`${REGISTRY}/charter.json`, { ...fabricCharterJSON(REGISTRY), locations: {
    manifest: `${REGISTRY}/snapshots/{manifest_version}.json`,
    latest: `${REGISTRY}/snapshots/latest.json`,
    definition: `${REGISTRY}/defs/{kind}/{urn_hash}/v{version}.json`,
  } });
  objects.set(`${REGISTRY}/snapshots/8.json`, served.manifest);
  await put('caps', EXTRACT_URN, 3, served.cap);
  for (const [urn, body] of Object.entries(served.media)) {
    await put('media', MediaUrn.fromString(urn).toString(), served.manifest.media[MediaUrn.fromString(urn).toString()] || 1, body);
  }
  await put('aliases', 'extract', 1, served.alias);
  for (const [name, body] of Object.entries(served.dims)) {
    await put('dims', name, (served.manifest.dims || {})[name] || body.version, body);
  }
  const asked = [];
  let offline = false;
  const fetch = async url => {
    asked.push(url);
    if (offline) throw new Error('offline');
    // The charter is asked for with a cache-bust query.
    const bare = url.split('?')[0];
    if (!objects.has(bare)) return { status: 404, ok: false, json: async () => ({}) };
    const body = objects.get(bare);
    return { status: 200, ok: true, json: async () => JSON.parse(JSON.stringify(body)) };
  };
  return { client: new FabricRegistryClient(REGISTRY, 8, { fetch }), fetch, asked, goOffline: () => { offline = true; } };
}

/** A synchronous lookup that throws the FabricRegistryError of `code`. */
function notHeld(lookup, code, what) {
  try {
    lookup();
  } catch (error) {
    assert(error instanceof FabricRegistryError, `${what}: ${error.stack}`);
    assertEqual(error.code, code, `${what}: ${error.message}`);
    return error;
  }
  throw new Error(`Assertion failed: ${what}: expected the lookup to say why it is not held`);
}

async function refusedRegistry(promise, code, what) {
  try {
    await promise;
  } catch (error) {
    assert(error instanceof FabricRegistryError, `${what}: ${error.stack}`);
    assertEqual(error.code, code, `${what}: ${error.message}`);
    return error;
  }
  throw new Error(`Assertion failed: ${what}: expected a refusal`);
}

// ---------------------------------------------------------------------------
// A fetch the registry refused, or did not answer, is reported as itself — the
// URL, the status and the manifest version — and never as a definition the
// registry does not have.
// ---------------------------------------------------------------------------

/**
 * A client over the fake registry whose answer to every URL `matches` picks
 * is `answer` — an HTTP status, or 'timeout' for a fetch that gets none.
 */
async function answeringRegistry(answer, matches = url => url.includes('/defs/')) {
  const { fetch } = await fakeRegistry();
  const asked = [];
  const answering = async url => {
    if (!matches(url)) return fetch(url);
    asked.push(url);
    if (answer === 'timeout') {
      const error = new Error('The operation timed out.');
      error.name = 'TimeoutError';
      throw error;
    }
    return { status: answer, ok: answer >= 200 && answer < 300, json: async () => ({}) };
  };
  return { client: new FabricRegistryClient(REGISTRY, 8, { fetch: answering }), asked };
}

const isManifest = url => url.endsWith('/snapshots/8.json');

// TEST7167: a manifest fetch the registry refuses (403) is reported as the
// refusal — the URL, the status and the manifest version — and not as a
// manifest that is not found.
async function test7167_aRefusedManifestFetchIsReportedAsTheRefusal() {
  const { client, asked } = await answeringRegistry(403, isManifest);
  const error = await refusedRegistry(client.manifest(), FabricRegistryErrorCodes.FETCH_FAILED, 'a refused manifest');
  assertEqual(error.what, 'manifest v8', 'what was fetched');
  assertEqual(error.url, `${REGISTRY}/snapshots/8.json`, 'where');
  assertEqual(error.manifestVersion, 8, 'for which manifest');
  assertEqual(error.cause, 'status', 'the registry answered');
  assertEqual(error.httpStatus, 403, 'with 403');
  for (const part of ['refused', 'HTTP 403', error.url, 'fabric manifest v8']) {
    assert(error.message.includes(part), `'${part}' is missing from: ${error.message}`);
  }
  assert(!error.message.toLowerCase().includes('not found'), error.message);
  assertEqual(asked.length, 1, 'asked once');
}

// TEST7168: a manifest the registry answers 404 for is the registry's word
// that it has no such manifest: NotFound, naming the URL and the status.
async function test7168_aManifestTheRegistryDoesNotHaveIsNotFound() {
  const { client } = await answeringRegistry(404, isManifest);
  const error = await refusedRegistry(client.manifest(), FabricRegistryErrorCodes.NOT_FOUND, 'an absent manifest');
  assert(error.message.includes('HTTP 404') && error.message.includes(`${REGISTRY}/snapshots/8.json`), error.message);
}

// TEST7169: a refused fetch of a cap, a media def, an alias or a dim is
// reported as the refusal, each with its own URL, the status and the manifest
// version it was fetched for.
async function test7169_aRefusedDefinitionFetchIsReportedAsTheRefusal() {
  const { client, asked } = await answeringRegistry(403);
  // Each fetch starts only when its refusal is awaited: started together,
  // a later one's rejection could land before anything handled it, and the
  // process would end on it as unhandled.
  const fetches = [
    [() => client.getCap(EXTRACT_URN), `cap '${EXTRACT_URN}'`],
    [() => client.getMediaDef(PDF), `media definition '${MediaUrn.fromString(PDF).toString()}'`],
    [() => client.getAlias('extract'), "alias 'extract'"],
    [() => client.getDim('language'), "dim 'language'"],
  ];
  for (const [fetch, what] of fetches) {
    const error = await refusedRegistry(fetch(), FabricRegistryErrorCodes.FETCH_FAILED, what);
    assertEqual(error.what, what, 'what was fetched');
    assertEqual(error.httpStatus, 403, `${what}: the status`);
    assertEqual(error.manifestVersion, 8, `${what}: the manifest`);
    assertEqual(asked.filter(url => url === error.url).length, 1, `${what} was fetched from ${error.url}`);
    assert(error.message.includes(error.url) && error.message.includes('403'), error.message);
  }
}

// TEST7211: a cap whose sides name the published media:enc=utf8;fmt=json
// refined by an absence (!ext) and by open keys (?list;?record) is held: its
// media footprint is that one definition, fetched at the version the manifest
// pins for it, and the cap keeps its URN as written.
async function test7211_aCapNamingAPublishedTypeRefinedByAbsenceIsHeld() {
  const json = 'media:enc=utf8;fmt=json';
  const content = 'media:enc=utf8;fmt=json;!ext';
  const anyShape = 'media:enc=utf8;fmt=json;?list;?record';
  const capUrn = CapUrn.fromString(`cap:in="${content}";out="${anyShape}";reference-probe`).toString();
  const jsonKey = MediaUrn.fromString(json).toString();
  const objects = new Map();
  const at = async (kind, name) => `${REGISTRY}/${kind}/${await sha256OfText(name)}/1.json`;
  objects.set(`${REGISTRY}/charter.json`, fabricCharterJSON(REGISTRY));
  objects.set(`${REGISTRY}/manifest/12.json`, {
    version: 12, previous: 11, caps: { [capUrn]: 1 }, media: { [jsonKey]: 1 }, aliases: {}, dims: {},
  });
  objects.set(await at('caps', capUrn), {
    urn: capUrn, title: 'Reference probe', aliases: ['reference-probe'], version: 1,
    args: [{ media_urn: content, name: 'input', required: true, sources: [{ stdin: content }] }],
    outputs: [{ media_urn: anyShape, name: 'output', output_description: 'out' }],
  });
  const mediaUrl = await at('media', jsonKey);
  objects.set(mediaUrl, mediaJSON(json, 'JSON', 1));
  const asked = [];
  const fetch = async url => {
    const bare = url.split('?')[0];
    asked.push(bare);
    if (!objects.has(bare)) return { status: 404, ok: false, json: async () => ({}) };
    return { status: 200, ok: true, json: async () => JSON.parse(JSON.stringify(objects.get(bare))) };
  };
  const client = new FabricRegistryClient(REGISTRY, 12, { fetch });

  const held = await client.getCap(capUrn);
  assertEqual(held.urn.getInSpec(), MediaUrn.fromString(content).toString(), 'the cap keeps its input as written');
  assertEqual(held.urn.getOutSpec(), MediaUrn.fromString(anyShape).toString(), 'the cap keeps its output as written');
  // Each side's type is drawn with the title of the definition it resolves to.
  for (const side of [content, anyShape]) {
    assertEqual(client.mediaDefinition(side).title, 'JSON', side);
  }
  assertEqual(asked.filter(url => url === mediaUrl).length, 1, 'the base definition is fetched once');
  assertEqual(asked.filter(url => url.includes('/media/')).length, 1, 'and no other media definition');
}

/** A registry serving a cap taking prose or pip requirements content and
 * giving JSON, and the prose, pip requirements and JSON definitions; its
 * manifest names the cap and the definitions `listed`. */
async function setProbeRegistry(listed) {
  const textContent = 'media:enc=utf8;text=prose|pip-requirements;!ext';
  const json = 'media:enc=utf8;fmt=json';
  const capUrn = CapUrn.fromString(`cap:in="${textContent}";out="${json}";set-probe`).toString();
  const titles = { 'media:enc=utf8;text=prose': 'Prose', 'media:enc=utf8;text=pip-requirements': 'Pip Requirements', [json]: 'JSON' };
  const objects = new Map();
  const at = async (kind, name) => `${REGISTRY}/${kind}/${await sha256OfText(name)}/1.json`;
  objects.set(`${REGISTRY}/charter.json`, fabricCharterJSON(REGISTRY));
  const media = {};
  for (const urn of listed) media[MediaUrn.fromString(urn).toString()] = 1;
  objects.set(`${REGISTRY}/manifest/12.json`, { version: 12, previous: 11, caps: { [capUrn]: 1 }, media, aliases: {}, dims: {} });
  objects.set(await at('caps', capUrn), {
    urn: capUrn, title: 'Set probe', aliases: ['set-probe'], version: 1,
    args: [{ media_urn: textContent, name: 'input', required: true, sources: [{ stdin: textContent }] }],
    outputs: [{ media_urn: json, name: 'output', output_description: 'out' }],
  });
  for (const [urn, title] of Object.entries(titles)) objects.set(await at('media', MediaUrn.fromString(urn).toString()), mediaJSON(urn, title, 1));
  const asked = [];
  const fetch = async url => {
    const bare = url.split('?')[0];
    asked.push(bare);
    if (!objects.has(bare)) return { status: 404, ok: false, json: async () => ({}) };
    return { status: 200, ok: true, json: async () => JSON.parse(JSON.stringify(objects.get(bare))) };
  };
  return { client: new FabricRegistryClient(REGISTRY, 12, { fetch }), capUrn, textContent, asked };
}

// TEST7350: a cap naming a set of values (prose or pip requirements content)
// is held with the definition of each shape of its base: the registry fetches
// the prose and the pip requirements definitions, each once, and the cap keeps
// its URN as written.
async function test7350_aCapNamingASetOfValuesIsHeldWithEachShape() {
  const prose = 'media:enc=utf8;text=prose';
  const pip = 'media:enc=utf8;text=pip-requirements';
  const { client, capUrn, textContent, asked } = await setProbeRegistry([prose, pip, 'media:enc=utf8;fmt=json']);
  const held = await client.getCap(capUrn);
  assertEqual(held.urn.getInSpec(), MediaUrn.fromString(textContent).toString(), 'the cap keeps its input as written');
  assertEqual(client.mediaDefinition(prose).title, 'Prose', 'the prose definition is held');
  assertEqual(client.mediaDefinition(pip).title, 'Pip Requirements', 'the pip requirements definition is held');
  assertEqual(asked.filter(url => url.includes('/media/')).length, 3, 'its three media definitions, each once');
}

// TEST7351: a manifest holding the prose definition and not the pip
// requirements one refuses a cap naming both, naming the shape it lacks.
async function test7351_aShapeTheManifestLacksIsRefusedByName() {
  const { client, capUrn, textContent } = await setProbeRegistry(['media:enc=utf8;text=prose', 'media:enc=utf8;fmt=json']);
  const error = await refusedRegistry(client.getCap(capUrn), FabricRegistryErrorCodes.NOT_FOUND, 'a shape the manifest lacks');
  assertEqual(error.message,
    `cap '${capUrn}' references media URN '${MediaUrn.fromString(textContent).toString()}', whose shape 'media:enc=utf8;text=pip-requirements' is not in manifest v12`,
    'the refusal names the shape');
}

// TEST8495: a media URN naming a set of values resolves, among what the
// registry holds, to the definition of each shape of its base, in the shapes'
// order, and is titled by each of them joined by " or "; a URN naming one kind
// has its one definition and title, and one with a shape the registry has no
// definition of has none.
async function test8495_aSetOfValuesIsTitledByEachShape() {
  const prose = 'media:enc=utf8;text=prose';
  const pip = 'media:enc=utf8;text=pip-requirements';
  const { client, capUrn, textContent } = await setProbeRegistry([prose, pip, 'media:enc=utf8;fmt=json']);
  await client.getCap(capUrn);
  assertEqual(client.shapeDefinitions(textContent).map(def => def.mediaUrn).join(' '), `${pip} ${prose}`,
    'the definition of each shape, in the shapes\' order');
  assertEqual(client.mediaTitle(textContent), 'Pip Requirements or Prose', 'titled by each shape');
  assertEqual(client.mediaTitle(prose), 'Prose', 'a URN of one kind has its one title');
  assertEqual(client.shapeDefinitions('media:enc=utf8;text=prose|absent-kind'), null, 'a shape the registry has no definition of');
  assertEqual(client.mediaTitle('media:enc=utf8;text=prose|absent-kind'), null, 'has no title');
}

// TEST7212: a media URN written as a reference resolves to the published definition without every tag that lets its key be absent (!k, ?k, k?=v); a tag that requires its key (k, k=v, k!=v) stays, and a URN with none is its own base.
function test7212_referenceBaseDropsTagsAdmittingAbsence() {
  for (const [reference, base] of [
    ['media:enc=utf8;fmt=json;!ext', 'media:enc=utf8;fmt=json'],
    ['media:enc=utf8;fmt=json;?list;?record', 'media:enc=utf8;fmt=json'],
    ['media:enc=utf8;fmt=json;list;record;!ext', 'media:enc=utf8;fmt=json;list;record'],
    ['media:ext?=pdf;image', 'media:image'],
    ['media:ext!=pdf;image', 'media:ext!=pdf;image'],
    ['media:enc=utf8;fmt=json', 'media:enc=utf8;fmt=json'],
    ['media:!void', 'media:'],
    ['media:void', 'media:void'],
  ]) {
    assertEqual(MediaUrn.fromString(reference).referenceBase().toString(), MediaUrn.fromString(base).toString(), reference);
  }
}

// TEST7170: a registry that answers 503 is reported with the 503 — never as a
// missing definition. (This mirror has no retry layer: the reference asks a
// 503 again before it reports it.)
async function test7170_aRegistryThatKeepsFailingIsReportedWithItsStatus() {
  const { client } = await answeringRegistry(503);
  const error = await refusedRegistry(client.getMediaDef(PDF), FabricRegistryErrorCodes.FETCH_FAILED, 'a 503');
  assertEqual(error.httpStatus, 503, 'the status');
}

// TEST7171: a registry that does not answer is reported as a fetch that timed
// out, with the URL and the manifest version.
async function test7171_aRegistryThatDoesNotAnswerIsReportedAsATimeout() {
  const { client } = await answeringRegistry('timeout');
  const error = await refusedRegistry(client.getMediaDef(PDF), FabricRegistryErrorCodes.FETCH_FAILED, 'no answer');
  assertEqual(error.cause, 'timed_out', 'timed out');
  assertEqual(error.manifestVersion, 8, 'the manifest');
  assert(error.message.includes('timed out') && error.message.includes(error.url), error.message);
}

// TEST7172: a definition the registry answers 404 for is the registry's word
// that it does not have it, and only that is NotFound.
async function test7172_aDefinitionTheRegistryDoesNotHaveIsNotFound() {
  const { client } = await answeringRegistry(404);
  // Each fetch starts only when its refusal is awaited (see TEST7169).
  for (const fetch of [() => client.getCap(EXTRACT_URN), () => client.getMediaDef(PDF), () => client.getAlias('extract')]) {
    const error = await refusedRegistry(fetch(), FabricRegistryErrorCodes.NOT_FOUND, 'an absent definition');
    assert(error.message.includes('HTTP 404') && error.message.includes(REGISTRY), error.message);
  }
}

// TEST7173: the synchronous lookups report a refused fetch as the refusal,
// where they used to come back empty — and answer that a definition the
// manifest does not name is not there.
async function test7173_aSynchronousLookupReportsARefusedFetch() {
  const { client } = await answeringRegistry(403);
  await refusedRegistry(client.getMediaDef(PDF), FabricRegistryErrorCodes.FETCH_FAILED, 'refused media');
  await refusedRegistry(client.getCap(EXTRACT_URN), FabricRegistryErrorCodes.FETCH_FAILED, 'refused cap');
  assertEqual(notHeld(() => client.mediaDefinition(PDF), FabricRegistryErrorCodes.FETCH_FAILED, 'the media lookup').httpStatus, 403, 'with its status');
  assertEqual(notHeld(() => client.capDefinition(EXTRACT_URN), FabricRegistryErrorCodes.FETCH_FAILED, 'the cap lookup').httpStatus, 403, 'with its status');
  assertEqual(client.mediaDefinition('media:named-by-no-manifest'), null, 'a media def the manifest does not name');
}

// TEST7174: a machine whose cap alias the registry refused to serve fails
// with the refusal, never as an undefined alias; an alias the registry does
// not have is still undefined.
async function test7174_aRefusedAliasIsReportedAsTheRefusalNotAsUndefined() {
  const { client } = await answeringRegistry(403);
  await refusedRegistry(client.getAlias('extract'), FabricRegistryErrorCodes.FETCH_FAILED, 'refused alias');
  let caught = null;
  try {
    parseMachine('[doc -> extract -> text]', client);
  } catch (error) {
    caught = error;
  }
  assert(caught instanceof MachineAbstractionError, `a resolution error: ${caught && caught.stack}`);
  assertEqual(caught.code, MachineAbstractionErrorCodes.DEFINITION_UNAVAILABLE, caught.message);
  assertEqual(caught.urn, 'extract', 'the alias');
  assertEqual(caught.error.httpStatus, 403, 'the refusal it carries');
  for (const part of ['refused', '403', 'extract', 'fabric manifest v8', REGISTRY]) {
    assert(caught.message.includes(part), `'${part}' is missing from: ${caught.message}`);
  }
  let undefinedAlias = null;
  try {
    parseMachine('[doc -> named-by-no-manifest -> text]', client);
  } catch (error) {
    undefinedAlias = error;
  }
  assert(undefinedAlias instanceof MachineSyntaxError && undefinedAlias.code === MachineSyntaxErrorCodes.UNDEFINED_ALIAS,
    `an undefined alias: ${undefinedAlias && undefinedAlias.stack}`);
}

// TEST7175: what a fetch came to is kept: a lookup that never fetches reports
// the refusal the fetch got, says a definition that has not been fetched is
// pending, and finds an alias the manifest does not name to be no alias.
async function test7175_aRefusedFetchIsRememberedByLookupsThatCannotWait() {
  const { client } = await answeringRegistry(403);
  notHeld(() => client.aliasTarget('extract'), FabricRegistryErrorCodes.PENDING, 'not fetched yet');
  await client.manifest();
  notHeld(() => client.mediaDefinition(PDF), FabricRegistryErrorCodes.PENDING, 'not fetched yet');
  await refusedRegistry(client.getAlias('extract'), FabricRegistryErrorCodes.FETCH_FAILED, 'refused alias');
  const refusal = notHeld(() => client.aliasTarget('extract'), FabricRegistryErrorCodes.FETCH_FAILED, 'remembered');
  assertEqual(refusal.httpStatus, 403, 'with its status');
  assertEqual(client.aliasTarget('named-by-no-manifest'), null, 'no alias by that name');
}

// TEST7176: a constant whose arg's media definition is in the registry, and
// whose fetch the registry refused, is reported as the refusal — the URL, the
// status and the manifest version — not as a definition that is not
// available.
async function test7176_aConstantWhoseDefinitionWasRefusedReportsTheRefusal() {
  const { client } = await fakeRegistry();
  await client.loadAll();
  const refusal = await refusedRegistry((await answeringRegistry(403)).client.getMediaDef(PAGES),
    FabricRegistryErrorCodes.FETCH_FAILED, 'the page limit refused');
  // The cap is held, and its page limit's definition is what the registry
  // refused.
  const definitions = {
    capDefinition: urn => client.capDefinition(urn),
    aliasTarget: name => client.aliasTarget(name),
    mediaDefinition: urn => {
      if (MediaUrn.fromString(urn).isEquivalent(MediaUrn.fromString(PAGES))) throw refusal;
      return client.mediaDefinition(urn);
    },
  };
  let caught = null;
  try {
    parseMachine('[(document=doc, max_pages=20) -> extract -> text]', definitions);
  } catch (error) {
    caught = error;
  }
  assert(caught instanceof MachineAbstractionError, `a resolution error: ${caught && caught.stack}`);
  assertEqual(caught.code, MachineAbstractionErrorCodes.DEFINITION_UNAVAILABLE, caught.message);
  assertEqual(caught.error, refusal, 'the refusal it carries');
  assert(!caught.message.includes('not available'), caught.message);
  assert(caught.message.includes('refused') && caught.message.includes('403'), caught.message);
}

// TEST6467: a cap is read from its versioned address, held to the definition
// rules, and cached together with every media definition it names; after
// that the client answers synchronously, as the definitions a machine is
// parsed against.
async function test6467_registryReadsACapWithEveryMediaItNames() {
  const { client, asked } = await fakeRegistry();
  notHeld(() => client.capDefinition(EXTRACT_URN), FabricRegistryErrorCodes.PENDING, 'nothing before a fetch');
  // Any spelling of the URN finds the one definition.
  const cap = await client.getCap(`cap:extract;out="${TEXT}";in="${PDF}"`);
  assertEqual(cap.title, 'Extract Text', 'the cap');
  assertEqual(cap.argNamed('max_pages').media_urn, PAGES, 'its args, by name');
  assert(client.capDefinition(EXTRACT_URN) === cap, 'held');
  // Every media it names: an arg's own and what it accepts, and every output's.
  for (const urn of [PDF, TEXT, PAGES, WHOLE, COUNT]) {
    assert(client.mediaDefinition(urn) !== null, `the media it names: ${urn}`);
  }
  assertEqual(client.mediaDefinition(PAGES).validation.min, 1, 'with its rules');
  assertEqual(asked.filter(url => url.endsWith('/snapshots/8.json')).length, 1, 'the manifest once');
  assert(asked.every(url => /\/(charter\.json\?cb=\d+|(snapshots\/8|defs\/(caps\/[0-9a-f]{64}\/v3|media\/[0-9a-f]{64}\/v[12]|aliases\/[0-9a-f]{64}\/v1))\.json)$/.test(url)),
    `only the charter and the versioned addresses it states: ${asked.join(', ')}`);
  await client.getCap(EXTRACT_URN);
  assertEqual(asked.filter(url => url.includes('/caps/')).length, 1, 'a held cap is not fetched again');
  // Asked for together, a definition is fetched once.
  const together = await fakeRegistry();
  await Promise.all([together.client.getCap(EXTRACT_URN), together.client.getCap(EXTRACT_URN), together.client.getMediaDef(PDF)]);
  assertEqual(together.asked.filter(url => url.includes('/caps/')).length, 1, 'one cap fetch');
  assertEqual(together.asked.length, new Set(together.asked).size, `no URL twice: ${together.asked.join(', ')}`);

  // A cap whose definition breaks a rule is refused where it is read, and not held.
  const broken = await fakeRegistry(served => { served.cap.args[1].name = 'max pages'; });
  await refusedRegistry(broken.client.getCap(EXTRACT_URN), FabricRegistryErrorCodes.VALIDATION, 'a definition that breaks a rule');
  notHeld(() => broken.client.capDefinition(EXTRACT_URN), FabricRegistryErrorCodes.VALIDATION, 'not held');
  // A cap one of whose media cannot be read is not held either.
  const lost = await fakeRegistry(served => { delete served.manifest.media[MediaUrn.fromString(PAGES).toString()]; });
  await refusedRegistry(lost.client.getCap(EXTRACT_URN), FabricRegistryErrorCodes.NOT_FOUND, 'a media definition the manifest does not name');
  notHeld(() => lost.client.capDefinition(EXTRACT_URN), FabricRegistryErrorCodes.NOT_FOUND, 'a cap without its media is not held');
  // A definition that says another version than the manifest pins is not it.
  const stale = await fakeRegistry(served => { served.cap.version = 2; });
  await refusedRegistry(stale.client.getCap(EXTRACT_URN), FabricRegistryErrorCodes.PARSE, 'another version');
}

// TEST6468: a media definition is read strictly: one without a title, of
// another URN, or of another version than the manifest pins is refused.
async function test6468_registryReadsAMediaDefinitionStrictly() {
  const { client } = await fakeRegistry();
  const pages = await client.getMediaDef(PAGES);
  assertEqual(pages.title, 'Page Limit', 'the title');
  assertEqual(pages.mediaUrn, MediaUrn.fromString(PAGES).toString(), 'its URN, canonical');
  assertEqual(JSON.stringify(pages.schema), '{"type":"integer"}', 'its schema');
  for (const [what, change] of [
    ['no title', served => { delete served.media[PAGES].title; }],
    ['another URN', served => { served.media[PAGES].urn = 'media:integer'; }],
    ['another version', served => { served.media[PAGES].version = 2; }],
  ]) {
    const { client: other } = await fakeRegistry(change);
    await refusedRegistry(other.getMediaDef(PAGES), FabricRegistryErrorCodes.PARSE, what);
  }
}

// TEST8048: the universal type `media:` is a definition like any other: a cap
// that names it is held with its definition, read at the version the manifest
// pins, and a cap whose manifest does not hold it is not held.
async function test8048_registryReadsTheUniversalTypeACapNames() {
  const universal = served => {
    served.cap.args.push({ media_urn: 'media:', name: 'anything', required: false, sources: [{ cli_flag: '--anything' }] });
    served.manifest.media['media:'] = 2;
    served.media['media:'] = mediaJSON('media:', 'Any Media', 2);
  };
  const { client, asked } = await fakeRegistry(universal);
  await client.getCap(EXTRACT_URN);
  assertEqual(client.mediaDefinition('media:').title, 'Any Media', 'the universal type is held with the cap, with its title');
  const at = `/defs/media/${await sha256OfText('media:')}/v2.json`;
  assertEqual(asked.filter(url => url.endsWith(at)).length, 1, 'read at its pinned version');

  const { client: lost } = await fakeRegistry(served => { universal(served); delete served.manifest.media['media:']; });
  await refusedRegistry(lost.getCap(EXTRACT_URN), FabricRegistryErrorCodes.NOT_FOUND, 'a manifest without the universal type');
  notHeld(() => lost.capDefinition(EXTRACT_URN), FabricRegistryErrorCodes.NOT_FOUND, 'a cap without it is not held');
}

// TEST6469: a client is pinned to one manifest: what it does not name is not
// found, never read from another snapshot; a manifest that is not whole, or
// reports another version, is refused; and there is no client of no manifest.
async function test6469_registryIsPinnedToOneManifest() {
  const { client, asked } = await fakeRegistry();
  await refusedRegistry(client.getCap('cap:in=media:x;nothing;out=media:y'), FabricRegistryErrorCodes.NOT_FOUND, 'a cap outside the manifest');
  assert(!asked.some(url => url.includes('/caps/')), 'nothing outside the manifest is fetched');
  const other = await fakeRegistry(served => { served.manifest.version = 7; });
  await refusedRegistry(other.client.manifest(), FabricRegistryErrorCodes.PARSE, 'a manifest of another version');
  const torn = await fakeRegistry(served => { served.manifest.caps[EXTRACT_URN] = 0; });
  await refusedRegistry(torn.client.manifest(), FabricRegistryErrorCodes.PARSE, 'a pin that is no version');
  const gone = await fakeRegistry(served => { delete served.manifest.aliases; });
  await refusedRegistry(gone.client.manifest(), FabricRegistryErrorCodes.PARSE, 'a manifest without its aliases');
  for (const version of [0, -1, 1.5, '8', undefined]) {
    assertThrowsMessage(() => new FabricRegistryClient(REGISTRY, version), 'manifest version', `version ${version}`);
  }
  // A host that follows the fabric is pinned to the manifest promoted as the latest.
  // The latest manifest is where the charter's `latest` location says.
  const promotedCharter = { ...fabricCharterJSON(REGISTRY), locations: { ...fabricCharterJSON(REGISTRY).locations, latest: `${REGISTRY}/promoted.json` } };
  const promoted = servingFetch({ [`${REGISTRY}/charter.json`]: promotedCharter,
    [`${REGISTRY}/promoted.json`]: { version: 8, promoted_at: '2026-10-14T00:00:00Z' } });
  assertEqual((await FabricRegistryClient.latest(REGISTRY, { fetch: promoted })).manifestVersion, 8, 'the latest');
  const unnamed = servingFetch({ [`${REGISTRY}/charter.json`]: promotedCharter, [`${REGISTRY}/promoted.json`]: { promoted_at: 'never' } });
  await refusedRegistry(FabricRegistryClient.latest(REGISTRY, { fetch: unnamed }), FabricRegistryErrorCodes.PARSE, 'a latest that names no version');
  const unchartered = servingFetch({ [`${REGISTRY}/manifest/8.json`]: { version: 8 } });
  await refusedRegistry(new FabricRegistryClient(REGISTRY, 8, { fetch: unchartered }).manifest(), FabricRegistryErrorCodes.CHARTER,
    'a registry with no charter serves nothing');
  const unreachable = new FabricRegistryClient(REGISTRY, 8, { fetch: async () => { throw new Error('offline'); } });
  await refusedRegistry(unreachable.manifest(), FabricRegistryErrorCodes.CHARTER, 'an unreachable registry has no charter to read');
}

// TEST6470: an alias is matched against what was asked; a cap can be got by
// its alias; and a client that has loaded its manifest is the definitions a
// machine is read against and the aliases it is written with.
async function test6470_registryAliasesAndMachinesReadAgainstIt() {
  const { client } = await fakeRegistry();
  assertEqual((await client.getAlias('EXTRACT')).target, EXTRACT_URN, 'an alias, by any case');
  const misnamed = await fakeRegistry(served => { served.alias.name = 'extractor'; });
  await refusedRegistry(misnamed.client.getAlias('extract'), FabricRegistryErrorCodes.PARSE, 'an alias object of another name');
  const nowhere = await fakeRegistry(served => { served.alias.target = 'not a urn'; });
  await refusedRegistry(nowhere.client.getAlias('extract'), FabricRegistryErrorCodes.VALIDATION, 'an alias of nothing');

  const { client: whole } = await fakeRegistry();
  assertEqual((await whole.getCap('extract')).title, 'Extract Text', 'a cap by its alias');
  await whole.loadAll();
  assertEqual(whole.cachedCaps().length, 1, 'every cap');
  assertEqual(whole.cachedMediaDefs().length, 5, 'every media definition');
  // A machine read against the registry: the step by its fabric alias, a
  // constant held to the page limit's rules.
  const machine = parseMachine('[(document=doc, max_pages=20) -> extract -> text]', whole);
  assert(machine.toMachineNotation().includes('max_pages=20'), machine.toMachineNotation());
  assertEqual(machine.toMachineNotationAliased(whole), '[(document=n0, max_pages=20) -> extract -> (text=n1)]', 'written by its alias, bindings in arg-URN order');
  assertThrowsMessage(() => parseMachine('[(document=doc, max_pages=0) -> extract -> text]', whole), 'minimum value 1', 'the rules hold');
  assert(JSON.parse(machine.toRenderPayloadJson(whole)).strands[0].nodes.every(node => node.title.length > 0), 'titles from the registry');
  whole.invalidate();
  notHeld(() => whole.capDefinition(EXTRACT_URN), FabricRegistryErrorCodes.PENDING, 'forgotten');
}

// ============================================================================
// The file media types a file's extension names, from the whole manifest,
// and what a file is.
//
// The fixture registry serves, at its charter's `definition` location, every
// media definition of fabric manifest 17 that carries the `ext=` file-type
// tag, and the JSON records that list an extension without one, as published
// (fixtures/fabric17_file_media.json). Its manifest names them all; what the
// client holds is what a test has it fetch first.
// ============================================================================

const FILE_MEDIA_FIXTURE = JSON.parse(fs.readFileSync(path.join(here, 'fixtures', 'fabric17_file_media.json'), 'utf8'));
const FILE_MEDIA_ANCHOR = 'https://fabric17.example';
const FILE_MEDIA_MANIFEST_VERSION = 17;
const CSV_FILE = 'media:enc=utf8;ext=csv;fmt=csv;list;record';
const TXT_FILE = 'media:enc=utf8;ext=txt;text=prose';
const PIP_FILE = 'media:enc=utf8;ext=txt;text=pip-requirements';
const DOWNLOAD_RESULT = 'media:download-result;enc=utf8;fmt=json;record';

/** A media definition as the registry publishes it. */
function fileTypeJSON(urn, title, mediaType, extensions, extra = {}) {
  return Object.assign({ urn: MediaUrn.fromString(urn).toString(), version: 1, media_type: mediaType, title, extensions }, extra);
}

/**
 * A registry pinned at manifest 17 whose manifest names every one of
 * `definitions` (URN → published JSON; the fixture's when not given), served
 * where its charter says. `served` lists every media definition it answered
 * with; `goOffline` makes every later fetch fail as an unreachable registry
 * does, and `goOnline` undoes it.
 */
async function fileMediaRegistry(definitions = FILE_MEDIA_FIXTURE.definitions) {
  const objects = new Map();
  objects.set(`${FILE_MEDIA_ANCHOR}/charter.json`, fabricCharterJSON(FILE_MEDIA_ANCHOR));
  const media = {};
  for (const def of Object.values(definitions)) {
    const urn = MediaUrn.fromString(def.urn).toString();
    media[urn] = def.version;
    objects.set(`${FILE_MEDIA_ANCHOR}/media/${await sha256OfText(urn)}/${def.version}.json`, def);
  }
  objects.set(`${FILE_MEDIA_ANCHOR}/manifest/${FILE_MEDIA_MANIFEST_VERSION}.json`,
    { version: FILE_MEDIA_MANIFEST_VERSION, previous: FILE_MEDIA_MANIFEST_VERSION - 1, caps: {}, media, aliases: {}, dims: {} });
  const served = [];
  let offline = false;
  const fetch = async url => {
    if (offline) throw new Error('the registry cannot be reached');
    const bare = url.split('?')[0];
    if (!objects.has(bare)) return { status: 404, ok: false, json: async () => ({}) };
    if (bare.startsWith(`${FILE_MEDIA_ANCHOR}/media/`)) served.push(bare);
    const body = objects.get(bare);
    return { status: 200, ok: true, json: async () => JSON.parse(JSON.stringify(body)) };
  };
  return {
    client: new FabricRegistryClient(FILE_MEDIA_ANCHOR, FILE_MEDIA_MANIFEST_VERSION, { fetch }),
    served,
    goOffline: () => { offline = true; },
    goOnline: () => { offline = false; },
  };
}

async function fileMediaUrns(client, extension) {
  return (await client.fileMediaForExtension(extension)).map(def => def.mediaUrn);
}

function assertSameList(actual, expected, message) {
  assertEqual(JSON.stringify(actual), JSON.stringify(expected), message);
}

// TEST607: file_media_for_extension answers no file type for an extension no
// definition of the manifest declares
async function test607_fileMediaForAnUnknownExtensionIsNone() {
  const { client } = await fileMediaRegistry({ pdf: fileTypeJSON('media:document;ext=pdf', 'PDF Document', 'application/pdf', ['pdf']) });
  assertSameList(await fileMediaUrns(client, 'zzzzunknown'), [], 'no definition declares .zzzzunknown');
}

// TEST608: file_media_for_extension answers the file media definitions that
// list the extension, whatever its case
async function test608_fileMediaForExtensionListsTheDeclaringDefinitions() {
  const { client } = await fileMediaRegistry({ pdf: fileTypeJSON('media:document;ext=pdf', 'PDF Document', 'application/pdf', ['pdf']) });
  const lower = await fileMediaUrns(client, 'pdf');
  assertSameList(lower, ['media:document;ext=pdf'], '.pdf');
  assertSameList(await fileMediaUrns(client, 'PDF'), lower, '.PDF');
}

// TEST609: a definition that lists an extension but carries no `ext=`
// file-type tag is content, not a file type: it is never a file type of the
// extension, even when it is held
async function test609_contentTypesThatListAnExtensionAreNoFileTypes() {
  const { client } = await fileMediaRegistry({
    result: fileTypeJSON(DOWNLOAD_RESULT, 'Model Download Result', 'application/json', ['json']),
    json: fileTypeJSON('media:enc=utf8;ext=json;fmt=json', 'JSON File', 'application/json', ['json']),
  });
  await client.getMediaDef(DOWNLOAD_RESULT);
  assertSameList(await fileMediaUrns(client, 'json'), ['media:enc=utf8;ext=json;fmt=json'], '.json');
}

function isFileTypeUrn(urn) {
  return MediaUrn.fromString(urn).getTag('ext') !== undefined;
}

// TEST7177: on a cold cache, a file's extension names every file media type
// the manifest declares for it, fetched from the registry: .csv and .yaml are
// known although nothing has fetched them, and the content-only JSON records
// a machine has fetched (a model download result) are no file types
async function test7177_extensionsNameTheManifestsFileTypesOnAColdCache() {
  const { client, served } = await fileMediaRegistry();
  await client.getMediaDef(DOWNLOAD_RESULT);
  const before = served.length;

  assertSameList(await fileMediaUrns(client, 'csv'), [CSV_FILE], '.csv');
  const yaml = [
    'media:enc=utf8;ext=yaml;fmt=yaml',
    'media:enc=utf8;ext=yaml;fmt=yaml;list',
    'media:enc=utf8;ext=yaml;fmt=yaml;list;record',
    'media:enc=utf8;ext=yaml;fmt=yaml;record',
  ];
  assertSameList(await fileMediaUrns(client, 'yaml'), yaml, '.yaml');
  assertSameList(await fileMediaUrns(client, 'YML'), yaml, '.YML');
  assertSameList(await fileMediaUrns(client, 'json'), [
    'media:enc=utf8;ext=json;fmt=json',
    'media:enc=utf8;ext=json;fmt=json;json-schema;record',
    'media:enc=utf8;ext=json;fmt=json;list',
    'media:enc=utf8;ext=json;fmt=json;list;record',
    'media:enc=utf8;ext=json;fmt=json;record',
  ], '.json');
  assertSameList(await fileMediaUrns(client, 'txt'), [PIP_FILE, TXT_FILE], '.txt');
  assertSameList(await fileMediaUrns(client, 'ts'), ['media:code;enc=utf8;ext=typescript;typescript', 'media:ext=ts;video'], '.ts');
  assertSameList(await fileMediaUrns(client, 'key'), ['media:document;ext=keynote', 'media:enc=utf8;ext=pem'], '.key');

  const fileTypes = Object.keys(FILE_MEDIA_FIXTURE.definitions).filter(isFileTypeUrn).length;
  assertEqual(fileTypes, 202, 'manifest 17 has 202 file media types');
  const fetched = served.slice(before);
  assertEqual(fetched.length, fileTypes, 'every file media type is fetched, and nothing else');
  assertEqual(new Set(fetched).size, fetched.length, 'each once');
}

// TEST7178: the file media types load only when a file's type is first asked,
// once: making the client and reading other definitions fetches none of
// them, and a second question fetches nothing more
async function test7178_fileMediaTypesLoadLazilyAndOnce() {
  const { client, served } = await fileMediaRegistry();
  assertEqual(served.length, 0, 'making the client fetches nothing');
  await client.getMediaDef('media:enc=utf8;fmt=json;model-list;record');
  assertEqual(served.length, 1, 'only the definition asked for is fetched');

  await fileMediaUrns(client, 'pdf');
  const afterFirst = served.length;
  assertEqual(afterFirst, 1 + 202, 'the first question loads every file media type');
  await fileMediaUrns(client, 'csv');
  await fileMediaUrns(client, 'md');
  assertEqual(served.length, afterFirst, 'the index is loaded once');
}

// TEST7179: file media types already held are not fetched again
async function test7179_cachedFileMediaTypesAreNotFetched() {
  const { client, served } = await fileMediaRegistry();
  for (const urn of Object.keys(FILE_MEDIA_FIXTURE.definitions)) await client.getMediaDef(urn);
  const before = served.length;
  assertSameList(await fileMediaUrns(client, 'csv'), [CSV_FILE], '.csv');
  assertEqual(served.length, before, 'nothing is fetched again');
}

// TEST7180: offline with a cold cache, a file's type cannot be told: the
// question fails, naming every file media type it could not load and why,
// and never answers from the part of the fabric that is held
async function test7180_offlineOnAColdCacheFailsNamingWhatItCouldNotLoad() {
  const { client, served, goOffline, goOnline } = await fileMediaRegistry();
  await client.getMediaDef(TXT_FILE);
  await client.getMediaDef('media:document;ext=pdf');
  const before = served.length;
  goOffline();

  const error = await refusedRegistry(client.fileMediaForExtension('txt'), FabricRegistryErrorCodes.FILE_TYPES, 'offline');
  assert(error.message.startsWith(`200 of the 202 file media types of manifest v${FILE_MEDIA_MANIFEST_VERSION} could not be loaded`), error.message);
  assert(error.message.includes(`${CSV_FILE}: the fetch of media definition '${CSV_FILE}' for fabric manifest v${FILE_MEDIA_MANIFEST_VERSION}`), error.message);
  assert(error.message.includes('the registry cannot be reached'), error.message);
  assert(!error.message.includes(`${TXT_FILE}:`), `a held type is not reported: ${error.message}`);
  assertEqual(error.failures.length, 200, 'one failure for each file type it could not load');
  assertEqual(served.length, before, 'nothing is served offline');

  goOnline();
  assertSameList(await fileMediaUrns(client, 'csv'), [CSV_FILE], '.csv once the registry answers');
}

// ---------------------------------------------------------------------------
// What a file is
// ---------------------------------------------------------------------------

function fileMediaTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'capdag-file-media-'));
}

function writeFileIn(dir, name, content) {
  const filePath = path.join(dir, name);
  fs.writeFileSync(filePath, content);
  return filePath;
}

/** A client over the fixture holding what a machine that has run a model download holds. */
async function warmMachineRegistry() {
  const { client } = await fileMediaRegistry();
  await client.getMediaDef(DOWNLOAD_RESULT);
  return client;
}

/** A detection that must fail with the FileMediaError of `code`. */
async function refusedDetection(promise, code, what) {
  try {
    await promise;
  } catch (error) {
    assert(error instanceof FileMediaError, `${what}: ${error.stack}`);
    assertEqual(error.code, code, `${what}: ${error.message}`);
    return error;
  }
  throw new Error(`Assertion failed: ${what}: expected the detection to fail`);
}

/**
 * One file of each common kind, its content, and the one kind a host with no
 * cartridge to ask takes it as.
 */
const NO_ADAPTER_TABLE = [
  ['notes.txt', 'A line of text.\n', TXT_FILE],
  ['requirements.txt', 'requests>=2.31\nflask==3.0  # web\n', PIP_FILE],
  ['people.csv', 'name,age\nann,30\n', CSV_FILE],
  ['rows.tsv', 'name\tage\nann\t30\n', 'media:enc=utf8;ext=tsv;fmt=tsv;list;record'],
  ['config.toml', 'a = 1\n', 'media:enc=utf8;ext=toml'],
  ['README.md', '# Title\n', 'media:enc=utf8;ext=md;text=prose'],
  ['run.log', 'started\n', 'media:enc=utf8;ext=log;text=prose'],
  ['page.html', '<html></html>', 'media:enc=utf8;ext=html'],
  ['notebook.ipynb', '{"cells": []}', 'media:enc=utf8;ext=jupyter;record'],
  ['report.pdf', '%PDF-1.4\n', 'media:document;ext=pdf'],
  ['letter.docx', 'PK', 'media:document;ext=docx'],
  ['sheet.xlsx', 'PK', 'media:document;ext=xlsx'],
  ['photo.png', '\u0089PNG', 'media:ext=png;image'],
  ['photo.jpg', 'ÿØ', 'media:ext=jpeg;image'],
  ['song.mp3', 'ID3', 'media:audio;ext=mp3'],
  ['clip.mp4', 'ftyp', 'media:ext=mp4;video'],
  ['bundle.zip', 'PK', 'media:archive;ext=zip'],
  ['app.ts', 'const answer: number = 42;\n', 'media:code;enc=utf8;ext=typescript;typescript'],
  ['server.key', '-----BEGIN PRIVATE KEY-----\nMIIE\n-----END PRIVATE KEY-----\n', 'media:enc=utf8;ext=pem'],
  ['talk.key', 'PK', 'media:document;ext=keynote'],
];

/**
 * Files whose kinds only the data cartridge tells apart, and the first two
 * kinds a host with no cartridge to ask refuses them naming.
 */
const REFUSED_WITHOUT_ADAPTERS = [
  ['a.json', '{"name": "ann"}', 'media:enc=utf8;ext=json;fmt=json', 'media:enc=utf8;ext=json;fmt=json;json-schema;record'],
  ['config.yaml', 'name: ann\n', 'media:enc=utf8;ext=yaml;fmt=yaml', 'media:enc=utf8;ext=yaml;fmt=yaml;list'],
  ['events.jsonl', '{"a":1}\n', 'media:enc=utf8;ext=ndjson;fmt=ndjson', 'media:enc=utf8;ext=ndjson;fmt=ndjson;list'],
  ['data.xml', '<a><b/></a>', 'media:enc=utf8;ext=xml;fmt=xml', 'media:enc=utf8;ext=xml;fmt=xml;list'],
];

// TEST7181: with no cartridge to ask (a host before its cartridges attach), a
// file is the one kind its content leaves standing: a .txt is prose unless its
// lines are pip requirements; a .ts is TypeScript unless its bytes are
// transport-stream packets; a .key is a Keynote document unless it opens as
// PEM. The shapes of JSON, YAML, NDJSON and XML are kinds no file is two of,
// which only the data cartridge tells apart, so without it such a file is
// refused, naming the first two of them
async function test7181_commonExtensionsAreTheirFileTypesWithoutAdapters() {
  const registry = await warmMachineRegistry();
  const dir = fileMediaTempDir();
  try {
    const wrong = [];
    for (const [name, content, expected] of NO_ADAPTER_TABLE) {
      const filePath = writeFileIn(dir, name, content);
      let got;
      try {
        got = (await detectFileMedia(filePath, registry, new NoAdapters(), new NoInvoker())).primary();
      } catch (error) {
        got = `error: ${error.message}`;
      }
      if (got !== expected) wrong.push(`${name}: ${got}, expected ${expected}`);
    }
    assert(wrong.length === 0, `wrongly identified:\n  ${wrong.join('\n  ')}`);

    const packet = Buffer.alloc(188);
    packet[0] = 0x47;
    const stream = writeFileIn(dir, 'broadcast.ts', Buffer.concat([packet, packet]));
    assertEqual((await detectFileMedia(stream, registry, new NoAdapters(), new NoInvoker())).primary(), 'media:ext=ts;video',
      'transport-stream packets');

    for (const [name, content, first, second] of REFUSED_WITHOUT_ADAPTERS) {
      const filePath = writeFileIn(dir, name, content);
      const refused = await refusedDetection(detectFileMedia(filePath, registry, new NoAdapters(), new NoInvoker()),
        FileMediaErrorCodes.TWO_KINDS, name);
      assertSameList([refused.path, refused.first, refused.second, refused.proven], [filePath, first, second, false], name);
    }

    const unknown = writeFileIn(dir, 'thing.zzzz', 'x');
    const error = await refusedDetection(detectFileMedia(unknown, registry, new NoAdapters(), new NoInvoker()),
      FileMediaErrorCodes.UNKNOWN_EXTENSION, 'an extension the fabric does not declare');
    assertEqual(error.extension, 'zzzz', 'the extension');
    const bare = writeFileIn(dir, 'Makefile', 'all:\n');
    await refusedDetection(detectFileMedia(bare, registry, new NoAdapters(), new NoInvoker()),
      FileMediaErrorCodes.NO_EXTENSION, 'a file with no extension');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// TEST7182: with the bundled cartridges' adapters (a desktop client), what a
// cartridge claims proves the one kind a file is: a JSON object is a JSON
// record, an array of objects a list of records, an object naming "$schema" a
// JSON Schema document; no cartridge is asked about a .csv or a .txt, and a
// .txt is prose or pip requirements by its own content
async function test7182_cartridgeClaimsProveRefinements() {
  // The adapter URNs the data cartridge declares: a host's adapters,
  // consulted one cartridge at a time for the first adapter of it some
  // candidate conforms to.
  class BundledAdapterSource extends AdapterSource {
    constructor() {
      super();
      this.registered = ['media:enc=utf8;fmt=json', 'media:enc=utf8;fmt=ndjson', 'media:enc=utf8;fmt=yaml', 'media:ext=xml']
        .map(urn => ['datacartridge', MediaUrn.fromString(urn)]);
    }

    adaptersFor(candidates) {
      const pairs = [];
      const seen = new Set();
      for (const [cartridgeId, adapterUrn] of this.registered) {
        if (seen.has(cartridgeId) || !candidates.some(c => c.conformsTo(adapterUrn))) continue;
        seen.add(cartridgeId);
        pairs.push([cartridgeId, adapterUrn]);
      }
      return pairs;
    }
  }

  // The one kind the data cartridge claims each of the test's files is: its
  // adapter's answer for that content.
  class BundledAdapters extends CartridgeAdapterInvoker {
    async invokeAdapterSelection(cartridgeId, filePath) {
      const claim = {
        'datacartridge record.json': 'media:enc=utf8;ext=json;fmt=json;record',
        'datacartridge rows.json': 'media:enc=utf8;ext=json;fmt=json;list;record',
        'datacartridge schema.json': 'media:enc=utf8;ext=json;fmt=json;json-schema;record',
      }[`${cartridgeId} ${path.basename(filePath)}`];
      if (claim === undefined) throw new Error(`${cartridgeId} was not expected to be asked about ${path.basename(filePath)}`);
      return [claim];
    }
  }

  const registry = await warmMachineRegistry();
  const dir = fileMediaTempDir();
  try {
    const detect = (name, content) =>
      detectFileMedia(writeFileIn(dir, name, content), registry, new BundledAdapterSource(), new BundledAdapters());

    assertSameList((await detect('record.json', '{"name": "ann"}')).media, ['media:enc=utf8;ext=json;fmt=json;record'], 'a JSON object');
    assertSameList((await detect('rows.json', '[{"name": "ann"}]')).media, ['media:enc=utf8;ext=json;fmt=json;list;record'],
      'an array of objects');
    assertSameList((await detect('schema.json', '{"$schema": "https://json-schema.org/draft/2020-12/schema"}')).media,
      ['media:enc=utf8;ext=json;fmt=json;json-schema;record'], 'a JSON Schema document');
    assertSameList((await detect('people.csv', 'name\nann\n')).media, [CSV_FILE], 'a CSV file');
    assertSameList((await detect('notes.txt', 'A line of text.\n')).media, [TXT_FILE], 'a .txt of prose');
    assertSameList((await detect('requirements.txt', 'numpy>=1.26\n')).media, [PIP_FILE], 'a .txt of pip requirements');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// TEST7183: from its name alone, before its content is read, a file may be
// any kind its extension names, and every one is listed: a .json may be any of
// JSON's shapes, a .txt prose or pip requirements
async function test7183_aFilesMediaByNameAloneIsEveryKindItsExtensionNames() {
  const registry = await warmMachineRegistry();
  assertSameList(await extensionMedia('json', registry), [
    'media:enc=utf8;ext=json;fmt=json',
    'media:enc=utf8;ext=json;fmt=json;json-schema;record',
    'media:enc=utf8;ext=json;fmt=json;list',
    'media:enc=utf8;ext=json;fmt=json;list;record',
    'media:enc=utf8;ext=json;fmt=json;record',
  ], '.json');
  assertSameList(await extensionMedia('TXT', registry), [PIP_FILE, TXT_FILE], '.TXT');
  assertSameList(await extensionMedia('ts', registry), ['media:code;enc=utf8;ext=typescript;typescript', 'media:ext=ts;video'], '.ts');
  await refusedDetection(extensionMedia('zzzz', registry), FileMediaErrorCodes.UNKNOWN_EXTENSION, '.zzzz');
}

// TEST7184: a refinement whose declared validation rules the content meets
// stands without a cartridge; one whose rules it fails falls; a definition
// with an invalid pattern is an error naming it
async function test7184_validationRulesProveOrDisproveARefinement() {
  const script = (urn, pattern) => fileTypeJSON(urn, 't', 'text/plain', ['txt'], { validation: { pattern } });
  const { client: registry } = await fileMediaRegistry({
    base: fileTypeJSON(TXT_FILE, 'Prose', 'text/plain', ['txt']),
    shebang: script('media:enc=utf8;ext=txt;shebang;text=prose', '^#!'),
  });
  const { client: broken } = await fileMediaRegistry({ broken: script('media:broken;enc=utf8;ext=txt;text=prose', '((') });
  const dir = fileMediaTempDir();
  try {
    const media = async (name, content) =>
      (await detectFileMedia(writeFileIn(dir, name, content), registry, new NoAdapters(), new NoInvoker())).media;
    assertSameList(await media('run.txt', '#!/bin/sh\n'), ['media:enc=utf8;ext=txt;shebang;text=prose'], 'a script');
    assertSameList(await media('prose.txt', 'hello\n'), [TXT_FILE], 'prose');

    const error = await refusedDetection(
      detectFileMedia(writeFileIn(dir, 'x.txt', 'x'), broken, new NoAdapters(), new NoInvoker()),
      FileMediaErrorCodes.INSPECTION_FAILED, 'an invalid pattern');
    assert(error.message.includes('media:broken;enc=utf8;ext=txt;text=prose'), error.message);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// ============================================================================
// cap-fab-renderer helpers — pure functions that do not require a DOM.
// The renderer class itself needs cytoscape + DOM and is exercised by hand
// in the browser; these tests cover the pure data transforms underneath it.
// ============================================================================

import {
  cardinalityLabel as rendererCardinalityLabel,
  cardinalityFromCap as rendererCardinalityFromCap,
  canonicalMediaUrn as rendererCanonicalMediaUrn,
  mediaNodeLabel as rendererMediaNodeLabel,
  buildBrowseGraphData as rendererBuildBrowseGraphData,
  buildStrandGraphData as rendererBuildStrandGraphData,
  collapseStrandShapeTransitions as rendererCollapseStrandShapeTransitions,
  buildRunGraphData as rendererBuildRunGraphData,
  buildEditorGraphData as rendererBuildEditorGraphData,
  buildResolvedMachineGraphData as rendererBuildResolvedMachineGraphData,
  classifyStrandCapSteps as rendererClassifyStrandCapSteps,
  validateStrandPayload as rendererValidateStrandPayload,
  validateRunPayload as rendererValidateRunPayload,
  validateEditorGraphPayload as rendererValidateEditorGraphPayload,
  validateResolvedMachinePayload as rendererValidateResolvedMachinePayload,
  validateStrandStep as rendererValidateStrandStep,
  validateBodyOutcome as rendererValidateBodyOutcome,
} from './cap-fab-renderer.js';

// TEST6471: Renderer cardinality label all four cases
function test6471_Renderer_cardinalityLabel_allFourCases() {
  assertEqual(rendererCardinalityLabel(false, false), '1\u21921', 'scalar-to-scalar');
  assertEqual(rendererCardinalityLabel(true, false),  'n\u21921', 'sequence-to-scalar');
  assertEqual(rendererCardinalityLabel(false, true),  '1\u2192n', 'scalar-to-sequence');
  assertEqual(rendererCardinalityLabel(true, true),   'n\u2192n', 'sequence-to-sequence');
}

// TEST6472: Renderer cardinality label uses unicode arrow
function test6472_Renderer_cardinalityLabel_usesUnicodeArrow() {
  // The label must use the real rightwards arrow (U+2192), not ASCII "->".
  // Downstream styling and tests depend on this glyph.
  const label = rendererCardinalityLabel(false, true);
  assert(label.includes('\u2192'), 'label should contain U+2192 rightwards arrow');
  assert(!label.includes('->'), 'label must not contain the ASCII replacement "->"');
}

// TEST6473: Renderer cardinality from cap finds stdin arg not first arg
function test6473_Renderer_cardinalityFromCap_findsStdinArgNotFirstArg() {
  // The main input arg is the one whose sources include a stdin source.
  // A naive implementation that reads args[0] would see `cli-only` (not a
  // sequence) and report 1→1 even though the stdin arg is a sequence.
  const cap = {
    urn: 'cap:in="media:enc=utf8;list";transcribe;out="media:enc=utf8"',
    args: [
      {
        display_name: 'cli-only',
        is_sequence: false,
        sources: [{ cli_flag: '--mode' }],
      },
      {
        display_name: 'main-input',
        is_sequence: true,
        sources: [{ stdin: {} }],
      },
    ],
    outputs: [{ media_urn: 'media:enc=utf8', is_sequence: false }],
  };
  assertEqual(rendererCardinalityFromCap(cap), 'n\u21921',
    'must pick the arg that has a stdin source, not args[0]');
}

// TEST6474: Renderer cardinality from cap scalar defaults when fields missing
function test6474_Renderer_cardinalityFromCap_scalarDefaultsWhenFieldsMissing() {
  // No args and no output: both sides collapse to 1 (scalar default).
  // If a bug makes the function return "n" for missing data, this fails.
  const cap = { urn: 'cap:in="media:";noop;out="media:"' };
  assertEqual(rendererCardinalityFromCap(cap), '1\u21921',
    'missing args/output must default to scalar on both sides');
}

// TEST6475: Renderer cardinality from cap output only sequence
function test6475_Renderer_cardinalityFromCap_outputOnlySequence() {
  // One scalar stdin arg, output is a sequence: expects 1→n.
  const cap = {
    urn: 'cap:in="media:enc=utf8";generate;out="media:enc=utf8;list"',
    args: [{ sources: [{ stdin: {} }], is_sequence: false }],
    // The main output is the one whose URN is `out=`, wherever it is listed
    // and however its tags are ordered; another output's cardinality is not
    // the cap's.
    outputs: [
      { media_urn: 'media:enc=utf8;rest', is_sequence: false },
      { media_urn: 'media:list;enc=utf8', is_sequence: true },
    ],
  };
  const otherIsTheSequence = { ...cap, outputs: [
    { media_urn: 'media:enc=utf8;rest', is_sequence: true },
    { media_urn: 'media:list;enc=utf8', is_sequence: false },
  ] };
  assertEqual(rendererCardinalityFromCap(otherIsTheSequence), '1→1',
    'a sequence on another output is not the main output\'s cardinality');
  assertEqual(rendererCardinalityFromCap(cap), '1\u2192n',
    'scalar stdin with sequence output must yield 1→n');
}

// TEST6476: Renderer cardinality from cap rejects string is sequence
function test6476_Renderer_cardinalityFromCap_rejectsStringIsSequence() {
  // The function must use strict `=== true` to avoid treating truthy strings
  // as booleans. "true" is a string, not a boolean — it must NOT be treated
  // as a sequence, because downstream renderers expect boolean semantics.
  const cap = {
    urn: 'cap:in="media:";x;out="media:"',
    args: [{ sources: [{ stdin: {} }], is_sequence: 'true' }],
    outputs: [{ media_urn: 'media:', is_sequence: 'true' }],
  };
  assertEqual(rendererCardinalityFromCap(cap), '1\u21921',
    'string "true" must not be treated as boolean true');
}

// TEST6478: Renderer cardinality from cap throws on non object
function test6478_Renderer_cardinalityFromCap_throwsOnNonObject() {
  // Fail-hard on invalid input; no fallback to a default cardinality.
  let threw = false;
  try {
    rendererCardinalityFromCap(null);
  } catch (e) {
    threw = true;
  }
  assert(threw, 'cardinalityFromCap(null) must throw');

  threw = false;
  try {
    rendererCardinalityFromCap('not-an-object');
  } catch (e) {
    threw = true;
  }
  assert(threw, 'cardinalityFromCap(string) must throw');
}

// TEST6479: Renderer canonical media urn normalizes tag order
function test6479_Renderer_canonicalMediaUrn_normalizesTagOrder() {
  // Two media URNs with identical tags in different input orders must
  // produce the same canonical string. If canonicalization is bypassed,
  // the two strings remain different and this test exposes it.
  const a = rendererCanonicalMediaUrn('media:video;h264;list');
  const b = rendererCanonicalMediaUrn('media:list;h264;video');
  assertEqual(a, b, 'tag-order differences must not survive canonicalization');
}

// TEST6480: Renderer canonical media urn preserves value tags
function test6480_Renderer_canonicalMediaUrn_preservesValueTags() {
  const c = rendererCanonicalMediaUrn('media:model;quant=q4');
  assert(c.includes('quant=q4'), 'value tag must be preserved');
}

// TEST6481: Renderer canonical media urn rejects cap urn
function test6481_Renderer_canonicalMediaUrn_rejectsCapUrn() {
  // MediaUrn.fromString enforces the media: prefix. Feeding a cap URN to
  // canonicalMediaUrn must fail hard.
  let threw = false;
  try {
    rendererCanonicalMediaUrn('cap:x;in="media:";out="media:"');
  } catch (e) {
    threw = true;
  }
  assert(threw, 'canonicalMediaUrn must reject non-media URNs');
}

// TEST6482: Renderer media node label rejects urn derived labels
function test6482_Renderer_mediaNodeLabel_rejectsUrnDerivedLabels() {
  let threw = false;
  let message = '';
  try {
    rendererMediaNodeLabel('media:video;quant=q4');
  } catch (e) {
    threw = true;
    message = e.message || '';
  }
  assert(threw, 'mediaNodeLabel must reject URN-derived labels');
  assert(message.includes('no longer supported'),
    'error must explain that explicit titles are required');
}

// TEST6483: Renderer build browse graph data rejects missing media titles
// TEST12872: the browse graph's caps are the caps the fabric defines — their
// args and outputs with their names — so a path found through it is a machine
// its caps resolve, written as notation.
function test12872_Renderer_browsePathIsAMachine() {
  const record = (urn, title, alias, input, output, inTitle, outTitle) => ({
    urn, title, aliases: [alias],
    in_spec: input, out_spec: output, in_media_title: inTitle, out_media_title: outTitle,
    args: [{ media_urn: input, name: 'input', required: true, sources: [{ stdin: input }] }],
    outputs: [{ media_urn: output, name: 'output', output_description: title }],
  });
  const pdf = 'media:document;ext=pdf';
  const text = 'media:enc=utf8;ext=txt;text=prose';
  const summary = 'media:enc=utf8;summary';
  const built = rendererBuildBrowseGraphData([
    record(`cap:in="${pdf}";extract;out="${text}"`, 'Extract', 'extract-pdf', pdf, text, 'PDF', 'Text'),
    record(`cap:in="${text}";summarize;out="${summary}"`, 'Summarize', 'summarize-text', text, summary, 'Text', 'Summary'),
  ]);
  const extract = built.capFab.edges.find(edge => edge.cap.title === 'Extract').cap;
  assertEqual(extract.args.map(arg => arg.name).join(','), 'input', 'a browse cap keeps its named args');
  assertEqual(extract.getOutputs().map(output => output.name).join(','), 'output', 'and its outputs');
  const [path] = built.capFab.findAllPaths(rendererCanonicalMediaUrn(pdf), rendererCanonicalMediaUrn(summary), 5);
  assertEqual(path.map(edge => edge.cap.title).join(','), 'Extract,Summarize', 'the path through both');
  const notation = machineFromCapPath(path).toMachineNotationMultiline();
  assert(notation.includes('extract') && notation.includes('summarize'), `the path is a machine of both caps: ${notation}`);

  const bare = { ...record(`cap:in="${pdf}";bare;out="${text}"`, 'Bare', 'bare', pdf, text, 'PDF', 'Text') };
  delete bare.aliases;
  let refused = null;
  try { rendererBuildBrowseGraphData([bare]); } catch (error) { refused = error; }
  assert(refused !== null && /alias/.test(refused.message), 'a record that is no cap definition is refused, not drawn as one');
}

function test6483_Renderer_buildBrowseGraphData_rejectsMissingMediaTitles() {
  let threw = false;
  let message = '';
  try {
    rendererBuildBrowseGraphData([
      {
        urn: 'cap:in="media:document;ext=pdf";extract;out="media:enc=utf8;ext=txt;text=prose"',
        title: 'Extract Text',
        in_spec: 'media:document;ext=pdf',
        out_spec: 'media:enc=utf8;ext=txt;text=prose',
        in_media_title: 'PDF',
        out_media_title: '',
      },
    ]);
  } catch (e) {
    threw = true;
    message = e.message || '';
  }
  assert(threw, 'browse builder must reject missing explicit media titles');
  assert(message.includes('out_media_title'),
    'error must identify the missing explicit media title field');
}

// ---------------- strand builder ----------------

let fixtureStepToken = 0;

function nextFixtureStepToken() {
  fixtureStepToken += 1;
  return `fixture-step-${fixtureStepToken}`;
}

function makeCapStep(capUrn, title, fromSpec, toSpec, inSeq, outSeq) {
  return {
    token_id: nextFixtureStepToken(),
    step_type: {
      Cap: {
        cap_urn: capUrn,
        title,
        specificity: 0,
        input_is_sequence: inSeq,
        output_is_sequence: outSeq,
        inputs: [{ arg_urn: fromSpec, source: 'StrandInput' }],
      },
    },
    from_spec: fromSpec,
    to_spec: toSpec,
  };
}

function makeForEachStep(mediaDef) {
  return {
    token_id: nextFixtureStepToken(),
    step_type: { ForEach: { media_def: mediaDef } },
    from_spec: mediaDef,
    to_spec: mediaDef,
  };
}

function makeCollectStep(mediaDef) {
  return {
    token_id: nextFixtureStepToken(),
    step_type: { Collect: { media_def: mediaDef } },
    from_spec: mediaDef,
    to_spec: mediaDef,
  };
}

// Build an intentionally linear fixture while still spelling the canonical
// stable-token producer graph that production payloads carry. ForEach changes
// cardinality but does not replace the current value producer; Collect does.
function wireLinearStepInputs(steps) {
  let producerToken = null;
  for (const step of steps) {
    if (step.step_type.Cap) {
      step.step_type.Cap.inputs = [{
        arg_urn: step.from_spec,
        source: producerToken === null
          ? 'StrandInput'
          : { Step: { token_id: producerToken } },
      }];
      producerToken = step.token_id;
    } else if (step.step_type.Collect) {
      producerToken = step.token_id;
    }
  }
  return steps;
}

// TEST6484: Renderer validate strand step rejects unknown variant
function test6484_Renderer_validateStrandStep_rejectsUnknownVariant() {
  // A step with an unknown variant must fail hard at validation; no
  // silent coercion.
  let threw = false;
  try {
    rendererValidateStrandStep({
      token_id: nextFixtureStepToken(),
      step_type: { WrongVariant: {} },
      from_spec: 'media:a',
      to_spec: 'media:a',
    }, 'test');
  } catch (e) {
    threw = true;
    assert(e.message.includes('WrongVariant'), 'error must name the bad variant');
  }
  assert(threw, 'unknown variant must throw');
}

// TEST6486: Renderer validate strand step requires boolean is sequence
function test6486_Renderer_validateStrandStep_requiresBooleanIsSequence() {
  // A Cap variant must have boolean is_sequence fields; number or string
  // must reject.
  let threw = false;
  try {
    rendererValidateStrandStep({
      token_id: nextFixtureStepToken(),
      step_type: { Cap: {
        cap_urn: 'cap:in="media:a";x;out="media:b"',
        title: 't',
        input_is_sequence: 1,  // number, not boolean
        output_is_sequence: false,
      }},
      from_spec: 'media:a',
      to_spec: 'media:b',
    }, 'test');
  } catch (e) {
    threw = true;
    assert(e.message.includes('input_is_sequence'), 'error must name the bad field');
  }
  assert(threw, 'non-boolean is_sequence must throw');
}

// TEST6487: Renderer classify strand cap steps cap flags
function test6487_Renderer_classifyStrandCapSteps_capFlags() {
  // Strand: ForEach → cap1 → cap2 → cap3 → Collect. cap1 should have
  // prevForEach=true; cap3 should have nextCollect=true; cap2 should
  // have neither.
  const steps = wireLinearStepInputs([
    makeForEachStep('media:document;ext=pdf;list'),
    makeCapStep('cap:in="media:document;ext=pdf";a;out="media:ext=png;image"', 'a', 'media:document;ext=pdf', 'media:ext=png;image', false, false),
    makeCapStep('cap:in="media:ext=png;image";b;out="media:ext=jpg"', 'b', 'media:ext=png;image', 'media:ext=jpg', false, false),
    makeCapStep('cap:in="media:ext=jpg";c;out="media:ext=txt;text=prose"', 'c', 'media:ext=jpg', 'media:ext=txt;text=prose', false, false),
    makeCollectStep('media:ext=txt;text=prose'),
  ]);
  const { capStepIndices, capFlags } = rendererClassifyStrandCapSteps(steps);
  assertEqual(capStepIndices.length, 3, 'three cap steps');
  assert(capFlags.get(1).prevForEach, 'cap1 has prevForEach');
  assert(!capFlags.get(1).nextCollect, 'cap1 has no nextCollect');
  assert(!capFlags.get(2).prevForEach, 'cap2 has no prevForEach');
  assert(!capFlags.get(2).nextCollect, 'cap2 has no nextCollect');
  assert(!capFlags.get(3).prevForEach, 'cap3 has no prevForEach');
  assert(capFlags.get(3).nextCollect, 'cap3 has nextCollect');
}

// TEST6488: Renderer classify strand cap steps nested forks
function test6488_Renderer_classifyStrandCapSteps_nestedForks() {
  // Nested strand: ForEach → cap1 → ForEach → cap2 → Collect → cap3 → Collect.
  // cap1 has prevForEach (outer), cap2 has prevForEach (inner) and
  // nextCollect (inner), cap3 has nextCollect (outer).
  const steps = wireLinearStepInputs([
    makeForEachStep('media:a;list'),
    makeCapStep('cap:in="media:a";a;out="media:b"', 'a', 'media:a', 'media:b', false, false),
    makeForEachStep('media:b;list'),
    makeCapStep('cap:in="media:b";b;out="media:c"', 'b', 'media:b', 'media:c', false, false),
    makeCollectStep('media:c'),
    makeCapStep('cap:in="media:c";c;out="media:d"', 'c', 'media:c', 'media:d', false, false),
    makeCollectStep('media:d'),
  ]);
  const { capFlags } = rendererClassifyStrandCapSteps(steps);
  assert(capFlags.get(1).prevForEach && !capFlags.get(1).nextCollect, 'cap1 outer entry');
  assert(capFlags.get(3).prevForEach && capFlags.get(3).nextCollect, 'cap2 inner both');
  assert(!capFlags.get(5).prevForEach && capFlags.get(5).nextCollect, 'cap3 outer exit');
}

// Helper: find an edge with the given source/target ids.
function findEdge(edges, source, target) {
  return edges.find(e => e.source === source && e.target === target);
}

function withMediaDisplayNames(payload, mediaDisplayNames) {
  return Object.assign({}, payload, {
    media_display_names: Object.assign({}, mediaDisplayNames),
  });
}

// TEST6489: Renderer build strand graph data single cap plain
function test6489_Renderer_buildStrandGraphData_singleCapPlain() {
  // Minimal strand with one plain 1→1 cap. Plan builder produces:
  //   input_slot → step_0 (cap) → output
  // (two edges, three nodes). No cardinality marker in the cap label
  // because input_is_sequence == output_is_sequence == false.
  const payload = withMediaDisplayNames({
    source_media_urn: 'media:a',
    target_media_urn: 'media:b',
    steps: wireLinearStepInputs([
      makeCapStep('cap:in="media:a";x;out="media:b"', 'x', 'media:a', 'media:b', false, false),
    ]),
  }, {
    'media:a': 'Source A',
    'media:b': 'Target B',
  });
  const built = rendererBuildStrandGraphData(payload);
  const nodeIds = built.nodes.map(n => n.id).sort();
  assertEqual(JSON.stringify(nodeIds), JSON.stringify(['input_slot', 'output', 'step_0']),
    'nodes are input_slot + step_0 + output (positional ids)');
  assertEqual(built.edges.length, 2, 'two edges: input_slot→step_0 and step_0→output');
  const capEdge = findEdge(built.edges, 'input_slot', 'step_0');
  assert(capEdge !== undefined, 'cap edge from input_slot to step_0 exists');
  assertEqual(capEdge.label, 'x', 'plain cap edge label is the cap title with no cardinality marker');
  const outEdge = findEdge(built.edges, 'step_0', 'output');
  assert(outEdge !== undefined, 'output edge from step_0 to output exists');
}

// TEST6491: Renderer build strand graph data sequence shows cardinality
function test6491_Renderer_buildStrandGraphData_sequenceShowsCardinality() {
  // A cap with input_is_sequence=true MUST emit "(n→1)" on its edge
  // label.
  const payload = withMediaDisplayNames({
    source_media_urn: 'media:a;list',
    target_media_urn: 'media:b',
    steps: wireLinearStepInputs([
      makeCapStep('cap:in="media:a;list";x;out="media:b"', 'x', 'media:a;list', 'media:b', true, false),
    ]),
  }, {
    'media:a;list': 'Source A List',
    'media:b': 'Target B',
  });
  const built = rendererBuildStrandGraphData(payload);
  const capEdge = findEdge(built.edges, 'input_slot', 'step_0');
  assert(capEdge !== undefined, 'cap edge exists');
  assert(capEdge.label.includes('(n\u21921)'),
    `cap edge label must include (n\u21921) marker; got: ${capEdge.label}`);
}

// TEST6492: Renderer build strand graph data foreach collect span
function test6492_Renderer_buildStrandGraphData_foreachCollectSpan() {
  // Strand: [ForEach, Cap, Collect]. Plan builder produces:
  //   input_slot (source) →direct→ step_1 (cap) — cap emits its own
  //                                              direct edge from prev
  //   input_slot →direct→ step_0 (foreach)      — created when Collect
  //   step_0 →iteration→ step_1                 — iteration edge
  //   step_1 →collection→ step_2 (collect)      — collection edge
  //   step_2 →direct→ output                    — output connector
  //
  // (six nodes: input_slot, step_0, step_1, step_2, output; five
  // edges.) ForEach and Collect are REAL nodes in the graph, not
  // labels on cap edges — they're distinct processing units in the
  // plan. This mirrors capdag's plan_builder.rs exactly.
  const payload = withMediaDisplayNames({
    source_media_urn: 'media:document;ext=pdf;list',
    target_media_urn: 'media:txt;list',
    steps: wireLinearStepInputs([
      makeForEachStep('media:document;ext=pdf;list'),
      makeCapStep('cap:in="media:document;ext=pdf";extract;out="media:ext=txt;text=prose"', 'extract', 'media:document;ext=pdf', 'media:ext=txt;text=prose', false, false),
      makeCollectStep('media:ext=txt;text=prose'),
    ]),
  }, {
    'media:document;ext=pdf;list': 'PDF List',
    'media:ext=txt;text=prose': 'Plain Text',
    'media:txt;list': 'Text List',
  });
  const built = rendererBuildStrandGraphData(payload);
  const nodeIds = built.nodes.map(n => n.id).sort();
  assertEqual(JSON.stringify(nodeIds),
    JSON.stringify(['input_slot', 'output', 'step_0', 'step_1', 'step_2']),
    'positional nodes for source, foreach, cap, collect, output');

  // The five edges the plan builder would produce:
  assert(findEdge(built.edges, 'input_slot', 'step_1') !== undefined,
    'cap direct edge input_slot→step_1 (prev wasn\'t advanced by ForEach)');
  assert(findEdge(built.edges, 'input_slot', 'step_0') !== undefined,
    'foreach input edge input_slot→step_0');
  assert(findEdge(built.edges, 'step_0', 'step_1') !== undefined,
    'iteration edge step_0→step_1 (body entry)');
  assert(findEdge(built.edges, 'step_1', 'step_2') !== undefined,
    'collection edge step_1→step_2 (body exit → collect)');
  assert(findEdge(built.edges, 'step_2', 'output') !== undefined,
    'output edge step_2→output');

  // ForEach and Collect nodes carry their canonical labels.
  const foreachNode = built.nodes.find(n => n.id === 'step_0');
  assertEqual(foreachNode.label, 'for each', 'ForEach node labeled "for each"');
  const collectNode = built.nodes.find(n => n.id === 'step_2');
  assertEqual(collectNode.label, 'collect', 'Collect node labeled "collect"');
}

// TEST6493: Renderer build strand graph data standalone collect
function test6493_Renderer_buildStrandGraphData_standaloneCollect() {
  // Strand with a standalone Collect (no enclosing ForEach). Plan
  // builder creates a Collect node consuming prev directly — plain
  // direct edge, no iteration/collection semantics.
  const payload = withMediaDisplayNames({
    source_media_urn: 'media:a',
    target_media_urn: 'media:b;list',
    steps: wireLinearStepInputs([
      makeCapStep('cap:in="media:a";x;out="media:b"', 'x', 'media:a', 'media:b', false, false),
      makeCollectStep('media:b'),
    ]),
  }, {
    'media:a': 'Source A',
    'media:b': 'Target B',
    'media:b;list': 'Target B List',
  });
  const built = rendererBuildStrandGraphData(payload);
  assert(findEdge(built.edges, 'input_slot', 'step_0') !== undefined,
    'cap edge input_slot → step_0');
  assert(findEdge(built.edges, 'step_0', 'step_1') !== undefined,
    'standalone collect edge step_0 → step_1 (Collect node)');
  assert(findEdge(built.edges, 'step_1', 'output') !== undefined,
    'output edge step_1 → output');
  const collectNode = built.nodes.find(n => n.id === 'step_1');
  assertEqual(collectNode.label, 'collect', 'Collect node labeled "collect"');
}

// TEST6494: Renderer build strand graph data unclosed for each body
function test6494_Renderer_buildStrandGraphData_unclosedForEachBody() {
  // Strand: [Cap_a, ForEach, Cap_b] with no closing Collect. The plan
  // builder's "unclosed ForEach" branch creates a ForEach node
  // connecting Cap_a to Cap_b via iteration, with prev becoming the
  // body exit (Cap_b).
  const payload = withMediaDisplayNames({
    source_media_urn: 'media:a',
    target_media_urn: 'media:c',
    steps: wireLinearStepInputs([
      makeCapStep('cap:in="media:a";a;out="media:b"', 'a', 'media:a', 'media:b', false, false),
      makeForEachStep('media:b'),
      makeCapStep('cap:in="media:b";b;out="media:c"', 'b', 'media:b', 'media:c', false, false),
    ]),
  }, {
    'media:a': 'Source A',
    'media:b': 'Intermediate B',
    'media:c': 'Target C',
  });
  const built = rendererBuildStrandGraphData(payload);
  // Cap_a connects from input_slot.
  assert(findEdge(built.edges, 'input_slot', 'step_0') !== undefined,
    'cap_a edge input_slot → step_0');
  // Cap_b still connects directly from step_0 (the ForEach didn't
  // advance prev). This mirrors plan_builder.
  assert(findEdge(built.edges, 'step_0', 'step_2') !== undefined,
    'cap_b direct edge step_0 → step_2');
  // ForEach node at step_1 with direct edge from step_0 and iteration
  // edge to step_2.
  assert(findEdge(built.edges, 'step_0', 'step_1') !== undefined,
    'foreach input edge step_0 → step_1');
  assert(findEdge(built.edges, 'step_1', 'step_2') !== undefined,
    'iteration edge step_1 → step_2 (body entry)');
  // Output connects from step_2 (body exit).
  assert(findEdge(built.edges, 'step_2', 'output') !== undefined,
    'output edge step_2 → output');
}

// TEST6495: Renderer build strand graph data nested for each throws
function test6495_Renderer_buildStrandGraphData_nestedForEachThrows() {
  // Nested ForEach without an intervening body cap in the outer
  // ForEach is an illegal nesting per plan_builder. The renderer
  // must throw the same error to surface the issue rather than
  // render a malformed graph.
  const payload = withMediaDisplayNames({
    source_media_urn: 'media:a;list',
    target_media_urn: 'media:a',
    steps: wireLinearStepInputs([
      makeForEachStep('media:a;list'),
      makeForEachStep('media:a'),
      makeCapStep('cap:in="media:a";x;out="media:a"', 'x', 'media:a', 'media:a', false, false),
    ]),
  }, {
    'media:a;list': 'Source A List',
    'media:a': 'Source A',
  });
  let threw = false;
  try {
    rendererBuildStrandGraphData(payload);
  } catch (e) {
    threw = true;
    assert(e.message.includes('nested ForEach'),
      'error must name the nested-ForEach violation');
  }
  assert(threw, 'nested ForEach without outer body cap must throw');
}

// TEST6496: Renderer collapse strand single cap body keeps cap own label
function test6496_Renderer_collapseStrand_singleCapBodyKeepsCapOwnLabel() {
  // User spec: ForEach/Collect are NOT rendered as nodes, and
  // the collapse does NOT relabel cap edges. Each cap edge
  // carries whatever label the strand builder emitted — the
  // cap's own cardinality marker (from its input/output sequence
  // flags) is the only source of truth.
  //
  // Strand [ForEach, Cap(extract, in=1, out=1), Collect],
  // source=pdf;list, target=txt;list. The extract cap itself is
  // 1→1, so its edge label has NO cardinality marker.
  //
  // Expected render shape: 3 nodes (input_slot, step_1, output),
  // with the entry edge labeled "extract" and an unlabeled
  // connector bridge to the output.
  const payload = withMediaDisplayNames({
    source_media_urn: 'media:document;ext=pdf;list',
    target_media_urn: 'media:txt;list',
    steps: wireLinearStepInputs([
      makeForEachStep('media:document;ext=pdf;list'),
      makeCapStep('cap:in="media:document;ext=pdf";extract;out="media:ext=txt;text=prose"', 'extract', 'media:document;ext=pdf', 'media:ext=txt;text=prose', false, false),
      makeCollectStep('media:ext=txt;text=prose'),
    ]),
  }, {
    'media:document;ext=pdf;list': 'PDF List',
    'media:ext=txt;text=prose': 'Plain Text',
    'media:txt;list': 'Text List',
  });
  const built = rendererBuildStrandGraphData(payload);
  const collapsed = rendererCollapseStrandShapeTransitions(built);

  const nodeIds = collapsed.nodes.map(n => n.id).sort();
  assertEqual(JSON.stringify(nodeIds),
    JSON.stringify(['input_slot', 'output', 'step_1']),
    'collapse removes the ForEach and Collect nodes; the remaining nodes are source + cap + target');

  // Exactly one edge input_slot → step_1 carrying just the cap
  // title — no (1→n) or (n→n) marker because the cap's own
  // cardinality is 1→1.
  const entryEdges = collapsed.edges.filter(e => e.source === 'input_slot' && e.target === 'step_1');
  assertEqual(entryEdges.length, 1,
    'phantom duplicate cap edge must be gone — exactly one edge from source to cap');
  assertEqual(entryEdges[0].label, 'extract',
    'entry edge carries just the cap title (cap is 1→1, no marker)');

  // The collect bridge is an unlabeled connector.
  const exitEdges = collapsed.edges.filter(e => e.source === 'step_1' && e.target === 'output');
  assertEqual(exitEdges.length, 1,
    'there is exactly one exit edge step_1 → output');
  assertEqual(exitEdges[0].label, '',
    'collect bridge is unlabeled');
}

// TEST6497: Renderer collapse strand unclosed for each body collapses
function test6497_Renderer_collapseStrand_unclosedForEachBodyCollapses() {
  // [Cap_a(1→1), ForEach, Cap_b(1→1)] with no Collect,
  // source=media:a, target=media:c. Cap_b's to_spec is media:c
  // which is equivalent to target_media_urn, so the output node is
  // merged into step_2.
  //
  // Since both caps are 1→1, neither carries a cardinality
  // marker in the render. The foreach step is just dropped;
  // no relabeling.
  //
  // Final: 3 nodes (input_slot, step_0, step_2), 2 edges.
  const payload = withMediaDisplayNames({
    source_media_urn: 'media:a',
    target_media_urn: 'media:c',
    steps: wireLinearStepInputs([
      makeCapStep('cap:in="media:a";a;out="media:b"', 'a', 'media:a', 'media:b', false, false),
      makeForEachStep('media:b'),
      makeCapStep('cap:in="media:b";b;out="media:c"', 'b', 'media:b', 'media:c', false, false),
    ]),
  }, {
    'media:a': 'Source A',
    'media:b': 'Intermediate B',
    'media:c': 'Target C',
  });
  const built = rendererBuildStrandGraphData(payload);
  const collapsed = rendererCollapseStrandShapeTransitions(built);

  const nodeIds = collapsed.nodes.map(n => n.id).sort();
  assertEqual(JSON.stringify(nodeIds),
    JSON.stringify(['input_slot', 'step_0', 'step_2']),
    'foreach node removed and output merged into step_2 (same URN as target)');

  // Exactly one edge from step_0 to step_2, labeled with just
  // cap_b's title — no foreach marker because cap_b is 1→1 and
  // the collapse doesn't relabel cap edges.
  const step0ToStep2 = collapsed.edges.filter(e => e.source === 'step_0' && e.target === 'step_2');
  assertEqual(step0ToStep2.length, 1,
    'exactly one step_0 → step_2 edge after dropping the foreach iteration');
  assertEqual(step0ToStep2[0].label, 'b',
    'cap_b edge carries just its title (1→1 cap, no marker)');

  // Cap_a's edge is unchanged.
  const capA = collapsed.edges.find(e => e.source === 'input_slot' && e.target === 'step_0');
  assert(capA !== undefined, 'cap_a edge input_slot → step_0 exists');
  assertEqual(capA.label, 'a', 'cap_a edge carries just its title');

  // After merging, step_2 becomes the render target — no separate
  // output node exists.
  const outputNode = collapsed.nodes.find(n => n.id === 'output');
  assertEqual(outputNode, undefined,
    'output node was merged into step_2 because their URNs are semantically equivalent');
  const mergedTarget = collapsed.nodes.find(n => n.id === 'step_2');
  assertEqual(mergedTarget.nodeClass, 'strand-target',
    'merged step_2 takes on the strand-target role');
}

// TEST6498: Renderer collapse strand standalone collect collapses
function test6498_Renderer_collapseStrand_standaloneCollectCollapses() {
  // [Cap, Collect] with no enclosing ForEach, source=media:a,
  // target=media:b;list (NOT equivalent to cap's to_spec media:b,
  // so the output node is retained after collapse).
  //
  // Collapse:
  //   - step_1 (standalone Collect) removed.
  //   - Synthesized bridging edge step_0 → output labeled "collect".
  //   - The cap edge input_slot → step_0 is unchanged because the
  //     cap is not inside any foreach body.
  //
  // Final: 3 nodes (input_slot, step_0, output), 2 edges.
  const payload = withMediaDisplayNames({
    source_media_urn: 'media:a',
    target_media_urn: 'media:b;list',
    steps: wireLinearStepInputs([
      makeCapStep('cap:in="media:a";x;out="media:b"', 'x', 'media:a', 'media:b', false, false),
      makeCollectStep('media:b'),
    ]),
  }, {
    'media:a': 'Source A',
    'media:b': 'Target B',
    'media:b;list': 'Target B List',
  });
  const built = rendererBuildStrandGraphData(payload);
  const collapsed = rendererCollapseStrandShapeTransitions(built);

  const nodeIds = collapsed.nodes.map(n => n.id).sort();
  assertEqual(JSON.stringify(nodeIds),
    JSON.stringify(['input_slot', 'output', 'step_0']),
    'collect node removed; only cap + source + target remain');

  const capEdge = collapsed.edges.find(e => e.source === 'input_slot' && e.target === 'step_0');
  assert(capEdge !== undefined, 'cap edge survives');
  assertEqual(capEdge.label, 'x',
    'cap edge carries just its title — no foreach cardinality markers because the cap is not inside a foreach body');

  const collectEdge = collapsed.edges.find(e => e.source === 'step_0' && e.target === 'output');
  assert(collectEdge !== undefined, 'step_0 → output edge synthesized by collect collapse');
  assertEqual(collectEdge.label, '',
    'the synthesized bridging edge for a standalone Collect is an unlabeled connector (cap labels carry all cardinality info)');
}

// TEST6499: Renderer collapse strand sequence producing cap before foreach
function test6499_Renderer_collapseStrand_sequenceProducingCapBeforeForeach() {
  // Regression test mirroring the user's real strand:
  // [Cap_disbind (output_is_sequence=true), ForEach, Cap_make_decision],
  // source = media:document;ext=pdf, target = media:decision (equivalent to
  // the last cap's to_spec).
  //
  // Expected render shape after collapse:
  //   input_slot → step_0 labeled "Disbind PDF Into Pages (1→n)"
  //       — from Disbind's own output_is_sequence flag, computed
  //       at build time by the strand builder.
  //   step_0 → step_2 labeled "Make a Decision" — no marker
  //       because make_decision is 1→1. The collapse does NOT
  //       add a (1→n) marker on this edge — the (1→n) belongs
  //       to the cap that actually produces the sequence
  //       (Disbind), NOT the cap that consumes one item from it.
  //   No separate output node because step_2's to_spec equals the
  //       strand target.
  const payload = withMediaDisplayNames({
    source_media_urn: 'media:document;ext=pdf',
    target_media_urn: 'media:decision',
    steps: wireLinearStepInputs([
      makeCapStep('cap:in="media:document;ext=pdf";disbind;out="media:page"', 'Disbind', 'media:document;ext=pdf', 'media:page', false, true),
      makeForEachStep('media:page'),
      makeCapStep('cap:in="media:page";decide;out="media:decision"', 'Make a Decision', 'media:page', 'media:decision', false, false),
    ]),
  }, {
    'media:document;ext=pdf': 'PDF',
    'media:page': 'Page',
    'media:decision': 'Decision',
  });
  const built = rendererBuildStrandGraphData(payload);
  const collapsed = rendererCollapseStrandShapeTransitions(built);

  const nodeIds = collapsed.nodes.map(n => n.id).sort();
  assertEqual(JSON.stringify(nodeIds),
    JSON.stringify(['input_slot', 'step_0', 'step_2']),
    'foreach node and duplicate output node both removed');

  // Disbind cap edge carries its own (1→n) marker from
  // output_is_sequence=true, NOT from the foreach flag.
  const disbind = collapsed.edges.find(e => e.source === 'input_slot' && e.target === 'step_0');
  assert(disbind !== undefined, 'Disbind edge input_slot → step_0 exists');
  assertEqual(disbind.label, 'Disbind (1\u2192n)',
    'Disbind edge reflects its own output_is_sequence=true cardinality');

  // make_decision cap edge — the plan-builder phantom direct
  // edge becomes the render-visible cap edge, carrying just the
  // cap title. No (1→n) marker: make_decision is 1→1, and the
  // collapse does NOT add cardinality markers based on foreach
  // context. The fan-out semantics come from Disbind's own
  // output_is_sequence flag, which is already visible on the
  // Disbind edge.
  const makeDecision = collapsed.edges.filter(e => e.source === 'step_0' && e.target === 'step_2');
  assertEqual(makeDecision.length, 1,
    'exactly one edge from Text Page to Decision (phantom not duplicated)');
  assertEqual(makeDecision[0].label, 'Make a Decision',
    'the make_decision edge carries just its title — 1→1 cap, no marker');

  // Duplicate target must be gone.
  const outputNode = collapsed.nodes.find(n => n.id === 'output');
  assertEqual(outputNode, undefined,
    'output node merged into step_2 because they represent the same URN');
}

// TEST6500: Renderer collapse strand plain cap merges trailing output
function test6500_Renderer_collapseStrand_plainCapMergesTrailingOutput() {
  // A strand with a single plain 1→1 cap whose to_spec equals
  // target_media_urn. The plan-builder topology produces:
  //   input_slot → step_0 (cap) → output
  // The collapse pass merges the trailing output edge because
  // step_0 and output represent the same URN (media:b).
  //
  // Final: 2 nodes (input_slot, step_0), 1 edge.
  const payload = withMediaDisplayNames({
    source_media_urn: 'media:a',
    target_media_urn: 'media:b',
    steps: wireLinearStepInputs([
      makeCapStep('cap:in="media:a";x;out="media:b"', 'x', 'media:a', 'media:b', false, false),
    ]),
  }, {
    'media:a': 'Source A',
    'media:b': 'Target B',
  });
  const built = rendererBuildStrandGraphData(payload);
  const collapsed = rendererCollapseStrandShapeTransitions(built);

  assertEqual(collapsed.nodes.length, 2,
    'duplicate output node merged into step_0 — 2 nodes remain');
  const outputNode = collapsed.nodes.find(n => n.id === 'output');
  assertEqual(outputNode, undefined,
    'output node dropped by merge');
  const mergedTarget = collapsed.nodes.find(n => n.id === 'step_0');
  assertEqual(mergedTarget.nodeClass, 'strand-target',
    'step_0 takes on the strand-target role after the merge');

  assertEqual(collapsed.edges.length, 1, 'single cap edge remains');
  assertEqual(collapsed.edges[0].source, 'input_slot');
  assertEqual(collapsed.edges[0].target, 'step_0');
  assertEqual(collapsed.edges[0].label, 'x', 'cap title preserved as edge label');
}

// TEST6501: Renderer collapse strand plain cap distinct target no merge
function test6501_Renderer_collapseStrand_plainCapDistinctTargetNoMerge() {
  // A strand with a single plain cap whose to_spec is NOT
  // equivalent to target_media_urn. The output node must be retained
  // and the trailing connector edge preserved.
  const payload = withMediaDisplayNames({
    source_media_urn: 'media:a',
    target_media_urn: 'media:b;list',
    steps: wireLinearStepInputs([
      makeCapStep('cap:in="media:a";x;out="media:b"', 'x', 'media:a', 'media:b', false, false),
    ]),
  }, {
    'media:a': 'Source A',
    'media:b': 'Target B',
    'media:b;list': 'Target B List',
  });
  const built = rendererBuildStrandGraphData(payload);
  const collapsed = rendererCollapseStrandShapeTransitions(built);

  assertEqual(collapsed.nodes.length, 3,
    'no merge because cap to_spec (media:b) and target (media:b;list) are semantically distinct');
  assert(collapsed.nodes.find(n => n.id === 'output') !== undefined,
    'output node retained');
  assert(collapsed.nodes.find(n => n.id === 'step_0') !== undefined,
    'step_0 retained');
}

// TEST6502: Renderer validate strand payload missing source media urn
function test6502_Renderer_validateStrandPayload_missingSourceMediaUrn() {
  let threw = false;
  try {
    rendererValidateStrandPayload({ target_media_urn: 'media:b', steps: [] });
  } catch (e) {
    threw = true;
    assert(e.message.includes('source_media_urn'), 'error must name source_media_urn');
  }
  assert(threw, 'missing source_media_urn must throw');
}

// TEST7120: Renderer requires the authoritative cap input graph
function test7120_Renderer_validateStrandPayload_requiresAuthoritativeInputs() {
  const step = makeCapStep(
    'cap:in="media:a";x;out="media:b"',
    'x', 'media:a', 'media:b', false, false
  );
  const payload = { source_media_urn: 'media:a', target_media_urn: 'media:b', steps: [step] };

  const missing = JSON.parse(JSON.stringify(payload));
  delete missing.steps[0].step_type.Cap.inputs;
  assertThrowsMessage(
    () => rendererValidateStrandPayload(missing),
    'inputs must be an array',
    'a cap cannot omit its data-flow graph'
  );

  const empty = JSON.parse(JSON.stringify(payload));
  empty.steps[0].step_type.Cap.inputs = [];
  assertThrowsMessage(
    () => rendererValidateStrandPayload(empty),
    'must include the primary input',
    'a cap cannot omit its primary input'
  );

  const duplicate = JSON.parse(JSON.stringify(payload));
  duplicate.steps[0].step_type.Cap.inputs.push(
    { arg_urn: 'media:a', source: 'StrandInput' }
  );
  assertThrowsMessage(
    () => rendererValidateStrandPayload(duplicate),
    "duplicates 'media:a'",
    'one cap cannot bind the same argument slot twice'
  );

  const unresolved = JSON.parse(JSON.stringify(payload));
  unresolved.steps[0].step_type.Cap.inputs[0].source = { Step: { token_id: 'missing-step' } };
  assertThrowsMessage(
    () => rendererValidateStrandPayload(unresolved),
    'does not resolve to a strand step',
    'a cap input cannot name an unknown producer'
  );
}

// ---------------- run builder ----------------

function test6503_Renderer_validateBodyOutcome_rejectsNegativeIndex() {
  let threw = false;
  try {
    rendererValidateBodyOutcome({ body_index: -1, foreach_token_id: null, success: true, cap_urns: [], failed_token_id: null, failed_arg_urn: null }, 'test');
  } catch (e) {
    threw = true;
  }
  assert(threw, 'negative body_index must throw');
}

// TEST7121: Renderer body outcomes require an explicit stable failure coordinate
function test7121_Renderer_validateBodyOutcome_requiresExplicitFailureCoordinate() {
  rendererValidateBodyOutcome(
    { body_index: 0, foreach_token_id: null, success: false, cap_urns: [], failed_token_id: null, failed_arg_urn: null },
    'unattributed'
  );
  let threw = false;
  try {
    rendererValidateBodyOutcome({ body_index: 0, success: false, cap_urns: [] }, 'missing');
  } catch (error) {
    threw = true;
    assert(error.message.includes('foreach_token_id must be present as null or a stable ForEach step token'),
      'missing execution-region coordinate error must state the required wire shape');
  }
  assert(threw, 'omitting foreach_token_id must fail hard');

  threw = false;
  try {
    rendererValidateBodyOutcome(
      { body_index: 0, foreach_token_id: null, success: false, cap_urns: [], failed_arg_urn: null },
      'missing-failure-coordinate'
    );
  } catch (error) {
    threw = true;
    assert(error.message.includes('must be present as null or a stable step token'),
      'missing failure coordinate error must state the required wire shape');
  }
  assert(threw, 'omitting failed_token_id must fail hard');

  threw = false;
  try {
    rendererValidateBodyOutcome(
      { body_index: 0, foreach_token_id: null, success: false, cap_urns: [], failed_token_id: null },
      'missing-argument-coordinate'
    );
  } catch (error) {
    threw = true;
    assert(error.message.includes('must be present as null or an attributed argument URN'),
      'missing argument coordinate error must state the required wire shape');
  }
  assert(threw, 'omitting failed_arg_urn must fail hard');

  assertThrowsMessage(
    () => rendererValidateBodyOutcome(
      { body_index: 1, foreach_token_id: null, success: true, cap_urns: [], failed_token_id: null, failed_arg_urn: null },
      'nonzero-linear'
    ),
    'linear and must use body_index 0',
    'a bare ordinal cannot address a second linear body'
  );

  assertThrowsMessage(
    () => rendererValidateBodyOutcome(
      { body_index: Number.MAX_SAFE_INTEGER + 1, foreach_token_id: 'tok-foreach', success: true, cap_urns: [], failed_token_id: null, failed_arg_urn: null },
      'unsafe-coordinate'
    ),
    'non-negative safe integer',
    'JSON transport must not round a body coordinate'
  );
}

// TEST7122: Renderer body outcomes reject execution-region tokens for non-ForEach steps
function test7122_Renderer_validateRunPayload_requiresForEachRegionCoordinate() {
  const strand = {
    source_media_urn: 'media:a',
    target_media_urn: 'media:b',
    steps: wireLinearStepInputs([
      makeCapStep('cap:in="media:a";convert;out="media:b"', 'convert', 'media:a', 'media:b', false, false),
    ]),
  };
  const payload = {
    resolved_strand: strand,
    body_outcomes: [{
      body_index: 0,
      foreach_token_id: strand.steps[0].token_id,
      success: true,
      cap_urns: [],
      failed_token_id: null,
      failed_arg_urn: null,
    }],
    visible_success_count: 1,
    visible_failure_count: 0,
    total_body_count: 1,
  };
  assertThrowsMessage(
    () => rendererValidateRunPayload(payload),
    'does not resolve to a ForEach strand step',
    'a body outcome cannot use a cap token as its execution-region coordinate'
  );

  const duplicateCoordinate = {
    ...payload,
    body_outcomes: [0, 1].map(() => ({
      body_index: 0,
      foreach_token_id: null,
      success: true,
      cap_urns: [],
      failed_token_id: null,
      failed_arg_urn: null,
    })),
  };
  assertThrowsMessage(
    () => rendererValidateRunPayload(duplicateCoordinate),
    "duplicate body coordinate 'linear:0'",
    'one execution coordinate cannot acquire two outcomes'
  );
}

// TEST6504: Renderer build run graph data pages successes and failures
function test6504_Renderer_buildRunGraphData_pagesSuccessesAndFailures() {
  // 6 successes, 4 failures. visible=3+2, total=10. Body has 2
  // caps (a, b). Each body replica is a chain of:
  //   entry node + body_step_0 (cap a) + body_step_1 (cap b)
  // = 3 nodes per body. Failed bodies truncate at failed_token_id
  // (cap b, idx=1) so `traceEnd=2` — same 3-node chain.
  //
  // Total replica nodes: (3 success × 3) + (2 failure × 3) = 15.
  //
  // Show-more nodes: one for 3 hidden successes, one for 2 hidden
  // failures.
  const strand = {
    source_media_urn: 'media:document;ext=pdf;list',
    target_media_urn: 'media:ext=txt;text=prose',
    steps: wireLinearStepInputs([
      makeForEachStep('media:document;ext=pdf;list'),
      makeCapStep('cap:in="media:document;ext=pdf";a;out="media:ext=png;image"', 'a', 'media:document;ext=pdf', 'media:ext=png;image', false, false),
      makeCapStep('cap:in="media:ext=png;image";b;out="media:ext=txt;text=prose"', 'b', 'media:ext=png;image', 'media:ext=txt;text=prose', false, false),
      makeCollectStep('media:ext=txt;text=prose'),
    ]),
  };
  const outcomes = [];
  for (let i = 0; i < 6; i++) {
    outcomes.push({ body_index: i, foreach_token_id: strand.steps[0].token_id, success: true, cap_urns: [], saved_paths: [], total_bytes: 0, duration_ms: 0, failed_token_id: null, failed_arg_urn: null });
  }
  for (let i = 6; i < 10; i++) {
    outcomes.push({
      body_index: i,
      foreach_token_id: strand.steps[0].token_id,
      success: false,
      cap_urns: [],
      saved_paths: [],
      total_bytes: 0,
      duration_ms: 0,
      failed_token_id: strand.steps[2].token_id,
      failed_arg_urn: null,
      error: 'oom',
    });
  }
  const payload = {
    resolved_strand: strand,
    media_display_names: {
      'media:document;ext=pdf;list': 'PDF List',
      'media:document;ext=pdf': 'PDF',
      'media:ext=png;image': 'PNG',
      'media:ext=txt;text=prose': 'Text',
    },
    body_outcomes: outcomes,
    visible_success_count: 3,
    visible_failure_count: 2,
    total_body_count: 10,
  };
  const built = rendererBuildRunGraphData(payload);

  let successNodes = 0;
  let failureNodes = 0;
  for (const n of built.replicaNodes) {
    if (n.classes === 'body-success') successNodes++;
    if (n.classes === 'body-failure') failureNodes++;
  }
  assertEqual(successNodes, 3 * 3, '3 success bodies × (1 entry + 2 body caps) = 9 success replica nodes');
  assertEqual(failureNodes, 2 * 3, '2 failure bodies × (1 entry + 2 body caps) = 6 failure replica nodes');

  // Show-more nodes: one for success (hidden 3), one for failure (hidden 2).
  const successShowMore = built.showMoreNodes.find(n => n.data.showMoreGroup === 'success');
  const failureShowMore = built.showMoreNodes.find(n => n.data.showMoreGroup === 'failure');
  assert(successShowMore !== undefined, 'success show-more present');
  assert(failureShowMore !== undefined, 'failure show-more present');
  assertEqual(successShowMore.data.hiddenCount, 3, 'success hidden count = 3');
  assertEqual(failureShowMore.data.hiddenCount, 2, 'failure hidden count = 2');
}

// TEST6505: Renderer run graph keeps an unattributed body failure at its entry
function test6505_Renderer_buildRunGraphData_unattributedFailureStopsAtEntry() {
  // A failure without failed_token_id is machine-scoped. The body remains
  // visible, but no cap is falsely presented as the failure location.
  //
  // Strand [ForEach, Cap, Collect] → body has 1 cap. Each body
  // replica emits 1 entry node + 1 body cap node = 2 nodes.
  const strand = {
    source_media_urn: 'media:document;ext=pdf;list',
    target_media_urn: 'media:ext=txt;text=prose',
    steps: wireLinearStepInputs([
      makeForEachStep('media:document;ext=pdf;list'),
      makeCapStep('cap:in="media:document;ext=pdf";a;out="media:ext=txt;text=prose"', 'a', 'media:document;ext=pdf', 'media:ext=txt;text=prose', false, false),
      makeCollectStep('media:ext=txt;text=prose'),
    ]),
  };
  const payload = {
    resolved_strand: strand,
    media_display_names: {
      'media:document;ext=pdf;list': 'PDF List',
      'media:document;ext=pdf': 'PDF',
      'media:ext=txt;text=prose': 'Text',
    },
    body_outcomes: [
      { body_index: 0, foreach_token_id: strand.steps[0].token_id, success: false, cap_urns: [], saved_paths: [], total_bytes: 0, duration_ms: 0, failed_token_id: null, failed_arg_urn: null, error: 'unknown' },
    ],
    visible_success_count: 0,
    visible_failure_count: 5,
    total_body_count: 1,
  };
  const built = rendererBuildRunGraphData(payload);
  let failureNodes = 0;
  for (const n of built.replicaNodes) {
    if (n.classes === 'body-failure') failureNodes++;
  }
  assertEqual(failureNodes, 1, 'only the body entry is shown for an unattributed failure');
}

// TEST6506: Renderer run graph resolves a failure by exact stable step token
function test6506_Renderer_buildRunGraphData_resolvesExactFailedStepToken() {
  const strand = {
    source_media_urn: 'media:a',
    target_media_urn: 'media:c',
    steps: wireLinearStepInputs([
      makeForEachStep('media:a;list'),
      // Canonical form places tags alphabetically: op after in/out.
      makeCapStep(
        'cap:in="media:a";x;out="media:b"',
        'x', 'media:a', 'media:b', false, false
      ),
      makeCapStep(
        'cap:in="media:b";y;out="media:c"',
        'y', 'media:b', 'media:c', false, false
      ),
      makeCollectStep('media:c'),
    ]),
  };
  const payload = {
    resolved_strand: strand,
    media_display_names: {
      'media:a': 'Source A',
      'media:a;list': 'Source A List',
      'media:b': 'Intermediate B',
      'media:c': 'Target C',
    },
    body_outcomes: [
      {
        body_index: 0,
        foreach_token_id: strand.steps[0].token_id,
        success: false,
        cap_urns: [],
        saved_paths: [],
        total_bytes: 0,
        duration_ms: 0,
        failed_token_id: strand.steps[2].token_id,
        failed_arg_urn: null,
        error: 'fail',
      },
    ],
    visible_success_count: 0,
    visible_failure_count: 1,
    total_body_count: 1,
  };
  const built = rendererBuildRunGraphData(payload);
  let failureNodes = 0;
  for (const n of built.replicaNodes) {
    if (n.classes === 'body-failure') failureNodes++;
  }
  // 1 entry + 2 body step nodes (cap x and cap y, truncated
  // at cap y) = 3 failure replica nodes.
  assertEqual(failureNodes, 3, 'trace truncates at cap y by stable token, yielding entry + 2 cap nodes');

  const invalid = JSON.parse(JSON.stringify(payload));
  invalid.body_outcomes[0].failed_token_id = 'missing-step-token';
  let threw = false;
  try {
    rendererBuildRunGraphData(invalid);
  } catch (error) {
    threw = true;
    assert(error.message.includes('does not resolve to a strand step'),
      'unknown token failure must identify the unresolved coordinate');
  }
  assert(threw, 'unknown failed_token_id must fail hard');
}

// TEST6507: Renderer build run graph data backbone has no foreach node
function test6507_Renderer_buildRunGraphData_backboneHasNoForeachNode() {
  // Regression test for the run-mode rendering fix: the backbone
  // delivered to cytoscape must NOT contain any strand-foreach or
  // strand-collect nodes. Run mode inherits the same cosmetic
  // collapse as strand mode so the foreach/collect execution-layer
  // concepts don't leak into the view as boxed nodes.
  //
  // User scenario: [Disbind (1→n), ForEach, make_decision] where
  // target_media_urn equals the last cap's to_spec, so the backbone
  // collapses to 3 nodes: input_slot, step_0 (Text Page),
  // step_2 (Decision, merged target). No separate `for each` or
  // `collect` boxes.
  const strand = {
    source_media_urn: 'media:document;ext=pdf',
    target_media_urn: 'media:decision',
    steps: wireLinearStepInputs([
      makeCapStep('cap:in="media:document;ext=pdf";disbind;out="media:page"', 'Disbind', 'media:document;ext=pdf', 'media:page', false, true),
      makeForEachStep('media:page'),
      makeCapStep('cap:in="media:page";decide;out="media:decision"', 'Make a Decision', 'media:page', 'media:decision', false, false),
    ]),
  };
  const payload = {
    resolved_strand: strand,
    media_display_names: {
      'media:document;ext=pdf': 'PDF',
      'media:page': 'Page',
      'media:decision': 'Decision',
    },
    body_outcomes: [],
    visible_success_count: 0,
    visible_failure_count: 0,
    total_body_count: 0,
  };
  const built = rendererBuildRunGraphData(payload);

  // Backbone must contain NO foreach/collect nodes.
  const foreachNodes = built.strandBuilt.nodes.filter(n => n.nodeClass === 'strand-foreach');
  const collectNodes = built.strandBuilt.nodes.filter(n => n.nodeClass === 'strand-collect');
  assertEqual(foreachNodes.length, 0, 'run backbone must not contain strand-foreach nodes');
  assertEqual(collectNodes.length, 0, 'run backbone must not contain strand-collect nodes');

  // The backbone fallback connector is the foreach-entry cap edge
  // that runs from the pre-foreach node to the body cap. It must
  // survive collapse so the target stays reachable even with zero
  // successful bodies.
  const backboneCapEdges = built.strandBuilt.edges.filter(e => e.edgeClass.indexOf('strand-cap-edge') >= 0);
  assert(backboneCapEdges.some(e => e.source === 'step_0' && e.target === 'step_2'),
    'foreach-entry backbone edge step_0 → step_2 must be present for fallback connectivity');

  // With zero outcomes, no replicas and no show-more nodes.
  assertEqual(built.replicaNodes.length, 0, 'no replica nodes when body_outcomes is empty');
  assertEqual(built.showMoreNodes.length, 0, 'no show-more nodes when no hidden outcomes');
}

// TEST6508: Renderer build run graph data all failed drops target placeholder
function test6508_Renderer_buildRunGraphData_allFailedDropsTargetPlaceholder() {
  // When every body fails, the strand target node was never
  // reached by any execution. The render drops BOTH the backbone
  // foreach-entry edge AND the orphaned target node so the user
  // doesn't see a stale "Decision" placeholder alongside their
  // failed replicas.
  const strand = {
    source_media_urn: 'media:document;ext=pdf',
    target_media_urn: 'media:decision',
    steps: wireLinearStepInputs([
      makeCapStep('cap:in="media:document;ext=pdf";disbind;out="media:page"', 'Disbind', 'media:document;ext=pdf', 'media:page', false, true),
      makeForEachStep('media:page'),
      makeCapStep('cap:in="media:page";decide;out="media:decision"', 'Make a Decision', 'media:page', 'media:decision', false, false),
    ]),
  };
  const payload = {
    resolved_strand: strand,
    media_display_names: {
      'media:document;ext=pdf': 'PDF',
      'media:page': 'Page',
      'media:decision': 'Decision',
    },
    body_outcomes: [
      { body_index: 0, foreach_token_id: strand.steps[1].token_id, success: false, cap_urns: [], saved_paths: [], total_bytes: 0, duration_ms: 0, failed_token_id: strand.steps[2].token_id, failed_arg_urn: null, error: 'boom' },
      { body_index: 1, foreach_token_id: strand.steps[1].token_id, success: false, cap_urns: [], saved_paths: [], total_bytes: 0, duration_ms: 0, failed_token_id: strand.steps[2].token_id, failed_arg_urn: null, error: 'boom' },
    ],
    visible_success_count: 3,
    visible_failure_count: 3,
    total_body_count: 2,
  };
  const built = rendererBuildRunGraphData(payload);

  // The dropped placeholder: step_2 (the merged strand target
  // "Decision") is absent from the backbone because all bodies
  // failed and the replicas didn't reach it.
  const hasStep2 = built.strandBuilt.nodes.some(n => n.id === 'step_2');
  assertEqual(hasStep2, false,
    'strand target placeholder must be dropped when zero successful replicas reach it');

  // The backbone foreach-entry edge is also gone — replicas
  // replaced it and there's no orphan target to connect.
  const foreachEntry = built.strandBuilt.edges.find(e =>
    e.edgeClass === 'strand-cap-edge' && e.foreachEntry === true);
  assertEqual(foreachEntry, undefined,
    'backbone foreach-entry edge must be dropped when replicas exist');

  // Each failed body renders as an entry node + N body-step
  // nodes. Body has 1 cap (make_decision), so 2 nodes per body.
  // 2 failed bodies × 2 nodes = 4 failure replica nodes.
  const failureNodes = built.replicaNodes.filter(n => n.classes === 'body-failure');
  assertEqual(failureNodes.length, 4,
    'two failed bodies × (entry + 1 body cap) = 4 failure replica nodes');

  // Disbind is the sequence producer, so its backbone node
  // (step_0) is ALSO dropped — the per-body entry nodes own
  // the per-item rendering. The only surviving backbone node
  // is the input_slot (avid-optic source PDF).
  const hasStep0 = built.strandBuilt.nodes.some(n => n.id === 'step_0');
  assertEqual(hasStep0, false,
    'sequence producer backbone node (Disbind output) is dropped; replicas own the per-body rendering');
  const hasInputSlot = built.strandBuilt.nodes.some(n => n.id === 'input_slot');
  assertEqual(hasInputSlot, true, 'input_slot survives as the shared source');
}

// TEST6509: Renderer build run graph data unclosed foreach success no merge
function test6509_Renderer_buildRunGraphData_unclosedForeachSuccessNoMerge() {
  // Strand without a Collect: [Disbind, ForEach, make_decision].
  // Under the floom-engine realize_strand semantics there's no Collect,
  // so each body produces its OWN terminal output. Successful
  // replicas do NOT merge into a shared target — each body has
  // its own separate decision.
  //
  // Expected replica shape per body:
  //   anchorNode (pre-foreach backbone) → entry (per-body Text Page)
  //                                    → body_n_0 (per-body Decision)
  //   (no merge edge back into the backbone)
  const strand = {
    source_media_urn: 'media:document;ext=pdf',
    target_media_urn: 'media:decision',
    steps: wireLinearStepInputs([
      makeCapStep('cap:in="media:document;ext=pdf";disbind;out="media:page"', 'Disbind', 'media:document;ext=pdf', 'media:page', false, true),
      makeForEachStep('media:page'),
      makeCapStep('cap:in="media:page";decide;out="media:decision"', 'Make a Decision', 'media:page', 'media:decision', false, false),
    ]),
  };
  const payload = {
    resolved_strand: strand,
    media_display_names: {
      'media:document;ext=pdf': 'PDF',
      'media:page': 'Page',
      'media:decision': 'Decision',
    },
    body_outcomes: [
      { body_index: 0, foreach_token_id: strand.steps[1].token_id, success: true, cap_urns: [], saved_paths: [], total_bytes: 0, duration_ms: 0, failed_token_id: null, failed_arg_urn: null },
    ],
    visible_success_count: 3,
    visible_failure_count: 3,
    total_body_count: 1,
  };
  const built = rendererBuildRunGraphData(payload);

  // step_2 (the merged strand target) was dropped because it's
  // a body cap step and there's no Collect to merge into.
  const hasStep2 = built.strandBuilt.nodes.some(n => n.id === 'step_2');
  assertEqual(hasStep2, false,
    'body cap node dropped; without Collect there is no shared merge target');

  // Each body produces its own entry + body cap chain: 2 nodes.
  const successNodes = built.replicaNodes.filter(n => n.classes === 'body-success');
  assertEqual(successNodes.length, 2,
    'one successful body × (entry + 1 body cap) = 2 replica nodes');

  // No replica edge targets the (now non-existent) step_2.
  const mergeEdges = built.replicaEdges.filter(e =>
    e.data && e.data.target === 'step_2');
  assertEqual(mergeEdges.length, 0,
    'no merge edges to step_2 because there is no Collect');

  // The fork edge from anchor (input_slot, because Disbind IS
  // the sequence producer whose backbone node is dropped) to
  // the per-body entry IS present.
  const forkEdges = built.replicaEdges.filter(e =>
    e.data && e.data.source === 'input_slot' && e.classes === 'body-success');
  assertEqual(forkEdges.length, 1, 'fork edge input_slot → body-0-entry exists');
}

// TEST6510: Renderer build run graph data closed foreach success merges at collect target
function test6510_Renderer_buildRunGraphData_closedForeachSuccessMergesAtCollectTarget() {
  // With a Collect closing the body, successful replicas DO merge
  // into the post-collect target so the flow converges.
  // Strand: [Disbind, ForEach, Cap_a, Cap_b, Collect] with a
  // downstream cap after Collect to make the post-collect target
  // a real separate node.
  //
  // Actually simpler: [ForEach, Cap_a, Collect] with source=list
  // and target=list.
  const strand = {
    source_media_urn: 'media:document;ext=pdf;list',
    target_media_urn: 'media:txt;list',
    steps: wireLinearStepInputs([
      makeForEachStep('media:document;ext=pdf;list'),
      makeCapStep('cap:in="media:document;ext=pdf";extract;out="media:ext=txt;text=prose"', 'extract', 'media:document;ext=pdf', 'media:ext=txt;text=prose', false, false),
      makeCollectStep('media:ext=txt;text=prose'),
    ]),
  };
  const payload = {
    resolved_strand: strand,
    media_display_names: {
      'media:document;ext=pdf;list': 'PDF List',
      'media:document;ext=pdf': 'PDF',
      'media:ext=txt;text=prose': 'Text',
      'media:txt;list': 'Text List',
    },
    body_outcomes: [
      { body_index: 0, foreach_token_id: strand.steps[0].token_id, success: true, cap_urns: [], saved_paths: [], total_bytes: 0, duration_ms: 0, failed_token_id: null, failed_arg_urn: null },
    ],
    visible_success_count: 3,
    visible_failure_count: 3,
    total_body_count: 1,
  };
  const built = rendererBuildRunGraphData(payload);

  // The post-collect target (output) is still present — it's the
  // strand target. Successful replicas merge into it.
  const hasOutput = built.strandBuilt.nodes.some(n => n.id === 'output');
  assertEqual(hasOutput, true,
    'post-collect target (output) stays because successful replicas merge into it');

  // One body × (entry + 1 body cap) = 2 replica nodes.
  const successNodes = built.replicaNodes.filter(n => n.classes === 'body-success');
  assertEqual(successNodes.length, 2,
    'one successful body × (entry + 1 body cap) = 2 replica nodes');

  // One merge edge from the last body cap to the output node.
  const mergeEdges = built.replicaEdges.filter(e =>
    e.data && e.data.target === 'output' && e.classes === 'body-success');
  assertEqual(mergeEdges.length, 1,
    'one merge edge from body cap replica to collect target');
}

// ---------------- editor-graph builder ----------------

function test6511_Renderer_validateEditorGraphPayload_rejectsUnknownKind() {
  let threw = false;
  try {
    rendererValidateEditorGraphPayload({
      elements: [{ kind: 'widget', graph_id: 'w1' }],
    });
  } catch (e) {
    threw = true;
    assert(e.message.includes('widget') || e.message.includes('kind'),
      'error must name the bad kind');
  }
  assert(threw, 'unknown element kind must throw');
}

// TEST6512: Renderer build editor graph data collapses caps into labeled edges
function test6512_Renderer_buildEditorGraphData_collapsesCapsIntoLabeledEdges() {
  // The notation analyzer emits a bipartite chain per cap
  // application: data_node → arg_edge → cap_node → arg_edge →
  // data_node. The machine builder collapses each cap into a
  // single labeled edge between the input and output data slots.
  // Cap nodes do NOT appear as cytoscape nodes. Cap tokenIds are
  // carried on the synthesized edge so editor cross-highlight
  // still resolves from the rendered edge to the cap's source
  // text.
  const data = {
    elements: [
      { kind: 'node', graph_id: 'n_src', label: 'n0', token_id: 't-src' },
      { kind: 'node', graph_id: 'n_dst', label: 'n1', token_id: 't-dst' },
      { kind: 'cap',  graph_id: 'c1',    label: 'my_cap', token_id: 't-cap', linked_cap_urn: 'cap:...' },
      { kind: 'edge', graph_id: 'e_in',  source_graph_id: 'n_src', target_graph_id: 'c1', label: 'in', token_id: 't-ein' },
      { kind: 'edge', graph_id: 'e_out', source_graph_id: 'c1', target_graph_id: 'n_dst', label: 'out', token_id: 't-eout' },
    ],
  };
  const built = rendererBuildEditorGraphData(data);

  // Only data-slot nodes survive. Cap is NOT a node.
  assertEqual(built.nodes.length, 2, 'only data-slot nodes are rendered');
  const nodeIds = built.nodes.map(n => n.data.id).sort();
  assertEqual(JSON.stringify(nodeIds), JSON.stringify(['n_dst', 'n_src']),
    'data-slot nodes preserved verbatim');
  assertEqual(built.nodes.every(n => n.data.kind === 'node'), true,
    'every surviving node has kind=node (no cap nodes)');

  // The cap is collapsed to a single labeled edge.
  assertEqual(built.edges.length, 1, 'one collapsed edge per cap application');
  const edge = built.edges[0];
  assertEqual(edge.data.source, 'n_src', 'edge source is the cap input data slot');
  assertEqual(edge.data.target, 'n_dst', 'edge target is the cap output data slot');
  assertEqual(edge.data.label, 'my_cap', 'edge label is the cap title');
  assertEqual(edge.data.tokenId, 't-cap',
    'edge carries the cap node tokenId so editor cross-highlight points to the cap in source text');
}

// TEST6513: Renderer build editor graph data loop marked edge gets loop class
function test6513_Renderer_buildEditorGraphData_loopMarkedEdgeGetsLoopClass() {
  // A cap marked `is_loop: true` must produce a `machine-loop`
  // edge so the stylesheet's dashed amber rule applies.
  const data = {
    elements: [
      { kind: 'node', graph_id: 'a', label: 'a', token_id: 't-a' },
      { kind: 'node', graph_id: 'b', label: 'b', token_id: 't-b' },
      { kind: 'cap',  graph_id: 'c', label: 'looped', token_id: 't-c', is_loop: true },
      { kind: 'edge', graph_id: 'e1', source_graph_id: 'a', target_graph_id: 'c', token_id: 't-e1' },
      { kind: 'edge', graph_id: 'e2', source_graph_id: 'c', target_graph_id: 'b', token_id: 't-e2' },
    ],
  };
  const built = rendererBuildEditorGraphData(data);
  assertEqual(built.edges.length, 1, 'one collapsed edge');
  assert(built.edges[0].classes.indexOf('machine-loop') >= 0,
    'loop-marked cap emits machine-loop class on the collapsed edge');
}

// TEST6514: Renderer build editor graph data cardinality from data slot sequence flags
function test6514_Renderer_buildEditorGraphData_cardinalityFromDataSlotSequenceFlags() {
  // Cardinality markers come from the source and target data
  // slots' `is_sequence` flags. A cap whose output data slot has
  // `is_sequence=true` shows "(1→n)" on its collapsed edge.
  const data = {
    elements: [
      { kind: 'node', graph_id: 'a', label: 'pdf',   token_id: 't-a', is_sequence: false },
      { kind: 'node', graph_id: 'b', label: 'pages', token_id: 't-b', is_sequence: true },
      { kind: 'cap',  graph_id: 'c', label: 'disbind', token_id: 't-c' },
      { kind: 'edge', graph_id: 'e1', source_graph_id: 'a', target_graph_id: 'c', token_id: 't-e1' },
      { kind: 'edge', graph_id: 'e2', source_graph_id: 'c', target_graph_id: 'b', token_id: 't-e2' },
    ],
  };
  const built = rendererBuildEditorGraphData(data);
  assertEqual(built.edges.length, 1, 'one collapsed edge');
  assertEqual(built.edges[0].data.label, 'disbind (1\u2192n)',
    'cardinality marker "(1→n)" derived from output data slot is_sequence=true');
}

// TEST6515: Renderer build editor graph data cap without complete args is dropped
function test6515_Renderer_buildEditorGraphData_capWithoutCompleteArgsIsDropped() {
  // A cap with no incoming or no outgoing argument edges (e.g.
  // the user is mid-typing) contributes nothing to the render.
  // The data slots are still emitted.
  const data = {
    elements: [
      { kind: 'node', graph_id: 'a', label: 'a', token_id: 't-a' },
      { kind: 'cap',  graph_id: 'c', label: 'halfway', token_id: 't-c' },
      { kind: 'edge', graph_id: 'e1', source_graph_id: 'a', target_graph_id: 'c', token_id: 't-e1' },
    ],
  };
  const built = rendererBuildEditorGraphData(data);
  assertEqual(built.nodes.length, 1, 'data slot emitted');
  assertEqual(built.edges.length, 0,
    'incomplete cap (no outgoing argument) drops out of the render');
}

// TEST6516: Renderer build editor graph data rejects edge with missing source
function test6516_Renderer_buildEditorGraphData_rejectsEdgeWithMissingSource() {
  let threw = false;
  try {
    rendererBuildEditorGraphData({
      elements: [
        { kind: 'edge', graph_id: 'e1', target_graph_id: 't' },
      ],
    });
  } catch (e) {
    threw = true;
  }
  assert(threw, 'edge without source_graph_id must throw');
}

// ---------------- resolved-machine builder ----------------

/** A cap definition with these args and outputs, held to the definition rules. */
function capOf(capUrn, title, args, outputs) {
  const cap = new Cap(CapUrn.fromString(capUrn), title, [title]);
  for (const arg of args) cap.addArg(arg);
  cap.setOutputs(outputs);
  validateCapDefinition(cap);
  return cap;
}

/** One step of a render payload, with every field the payload carries. */
function payloadEdge(alias, capUrn, title, assignment, outputs, extra = {}) {
  return Object.assign({
    alias, cap_urn: capUrn, title, is_loop: false, retry: 0, on_error: 'fail', included_as: [], assignment, outputs,
  }, extra);
}

const EXTRACT_PAYLOAD_EDGE = payloadEdge('edge_0', 'cap:in="media:document;ext=pdf";extract;out="media:enc=utf8;ext=txt;text=prose"',
  'Extract Text',
  [{ cap_arg_media_urn: 'media:document;ext=pdf', arg_name: 'input', source_node: 'n0' }],
  [{ output_media_urn: 'media:enc=utf8;ext=txt;text=prose', output_name: 'output', node: 'n1' }]);

/** The edges of a built machine graph as `source->target:label`. */
const drawnEdges = built => built.edges.map(e => `${e.data.source}->${e.data.target}:${e.data.label}`);

// TEST6517: a chain draws its data nodes and one node per step, with an edge
// into each step per binding and out of it per output, labelled by name.
function test6517_Renderer_buildResolvedMachineGraphData_singleStrandLinearChain() {
  const payload = {
    strands: [{
      nodes: [
        { id: 'n0', urn: 'media:document;ext=pdf', title: 'PDF' },
        { id: 'n1', urn: 'media:enc=utf8;ext=txt;text=prose', title: 'Plain Text' },
        { id: 'n2', urn: 'media:embedding;record', title: 'Embedding Record' },
      ],
      edges: [
        EXTRACT_PAYLOAD_EDGE,
        payloadEdge('edge_1', 'cap:in=media:enc=utf8;embed;out="media:embedding;record"', 'Generate Embedding',
          [{ cap_arg_media_urn: 'media:enc=utf8', arg_name: 'text', source_node: 'n1' }],
          [{ output_media_urn: 'media:embedding;record', output_name: 'embedding', node: 'n2' }]),
      ],
      input_anchor_nodes: ['n0'],
      output_anchor_nodes: ['n2'],
    }],
  };
  const built = rendererBuildResolvedMachineGraphData(payload);
  assertEqual(built.nodes.length, 5, 'three data nodes and two steps');
  assertEqual(JSON.stringify(drawnEdges(built)), JSON.stringify([
    'n0->machine-step-0:input', 'machine-step-0->n1:output', 'n1->machine-step-1:text', 'machine-step-1->n2:embedding',
  ]), 'into and out of each step');
  const step = built.nodes.find(n => n.data.id === 'machine-step-0');
  assertEqual(step.data.label, 'Extract Text', "the step is labelled with its cap's title");
  assertEqual(step.classes, 'machine-step', 'a step');
  const n0 = built.nodes.find(n => n.data.id === 'n0');
  const n2 = built.nodes.find(n => n.data.id === 'n2');
  assertEqual(n0.data.label, 'PDF', 'node label must come from explicit title');
  assert(n0.classes.indexOf('strand-source') >= 0, 'input anchor node carries strand-source class');
  assert(n2.classes.indexOf('strand-target') >= 0, 'output anchor node carries strand-target class');
}

// TEST6518: a step that runs once per item draws its node and its edges in the
// loop style, and a step's policy is drawn on it.
function test6518_Renderer_buildResolvedMachineGraphData_loopEdgeGetsLoopClass() {
  const payload = {
    strands: [{
      nodes: [
        { id: 'n0', urn: 'media:enc=utf8;page', title: 'Page' },
        { id: 'n1', urn: 'media:decision;enc=utf8;fmt=json;record', title: 'Decision Record' },
      ],
      edges: [payloadEdge('edge_0', 'cap:in=media:enc=utf8;make-decision;out="media:decision;enc=utf8;fmt=json;record"', 'Make Decision',
        [{ cap_arg_media_urn: 'media:enc=utf8', arg_name: 'page', source_node: 'n0' }],
        [{ output_media_urn: 'media:decision;enc=utf8;fmt=json;record', output_name: 'decision', node: 'n1' }],
        { is_loop: true, retry: 2, on_error: 'absent' })],
      input_anchor_nodes: ['n0'],
      output_anchor_nodes: ['n1'],
    }],
  };
  const built = rendererBuildResolvedMachineGraphData(payload);
  assertEqual(built.edges.length, 2, 'one edge in, one out');
  for (const edge of built.edges) {
    assert(edge.classes.indexOf('machine-loop') >= 0, 'is_loop=true must produce a machine-loop class on its edges');
  }
  const step = built.nodes.find(n => n.data.id === 'machine-step-0');
  assert(step.classes.indexOf('machine-step-loop') >= 0, 'and on its node');
  assertEqual(step.data.label, 'Make Decision\n{retry=2, on_error=absent}', 'the policy on the step');
}

// TEST6519: a step given several members draws an edge per binding; a
// constant is a node of its own; a source is given nothing and a sink has
// nothing taken, and both are drawn.
function test6519_Renderer_buildResolvedMachineGraphData_fanInProducesEdgePerAssignment() {
  const payload = {
    strands: [{
      nodes: [
        { id: 'n0', urn: 'media:ext=png;image', title: 'PNG Image' },
        { id: 'n1', urn: 'media:enc=utf8;model-spec', title: 'Model Spec' },
        { id: 'n2', urn: 'media:enc=utf8;image-description', title: 'Image Description' },
      ],
      edges: [
        payloadEdge('edge_0', 'cap:in=media:void;now;out="media:ext=png;image"', 'Capture', [],
          [{ output_media_urn: 'media:ext=png;image', output_name: 'image', node: 'n0' }]),
        payloadEdge('edge_1', 'cap:in="media:ext=png;image";describe-image;out="media:enc=utf8;image-description"', 'Describe Image', [
          { cap_arg_media_urn: 'media:ext=png;image', arg_name: 'image', source_node: 'n0' },
          { cap_arg_media_urn: 'media:enc=utf8;model-spec', arg_name: 'model', source_node: 'n1' },
          { cap_arg_media_urn: 'media:integer;max-tokens', arg_name: 'max_tokens', constant: 200 },
        ], [{ output_media_urn: 'media:enc=utf8;image-description', output_name: 'description', node: 'n2' }]),
        payloadEdge('edge_2', 'cap:in="media:enc=utf8;image-description";publish;out=media:void', 'Publish',
          [{ cap_arg_media_urn: 'media:enc=utf8;image-description', arg_name: 'report', source_node: 'n2' }], []),
      ],
      input_anchor_nodes: ['n1'],
      output_anchor_nodes: [],
    }],
  };
  const built = rendererBuildResolvedMachineGraphData(payload);
  assertEqual(JSON.stringify(drawnEdges(built)), JSON.stringify([
    'machine-step-0->n0:image',
    'n0->machine-step-1:image', 'n1->machine-step-1:model', 'machine-constant-0->machine-step-1:max_tokens',
    'machine-step-1->n2:description',
    'n2->machine-step-2:report',
  ]), 'a source, a step of three members, a sink');
  const constant = built.nodes.find(n => n.data.id === 'machine-constant-0');
  assertEqual(constant.data.label, '200', 'the constant');
  assertEqual(constant.classes, 'machine-constant', 'drawn as a constant');
}

// TEST6520: Renderer build resolved machine graph data multi strand keeps strands disjoint
function test6520_Renderer_buildResolvedMachineGraphData_multiStrandKeepsStrandsDisjoint() {
  // Node ids are unique across strands (every library names them from one
  // counter), and every node and step of both strands is drawn.
  const payload = {
    strands: [
      {
        nodes: [
          { id: 'n0', urn: 'media:document;ext=pdf', title: 'PDF' },
          { id: 'n1', urn: 'media:enc=utf8;ext=txt;text=prose', title: 'Plain Text' },
        ],
        edges: [EXTRACT_PAYLOAD_EDGE],
        input_anchor_nodes: ['n0'],
        output_anchor_nodes: ['n1'],
      },
      {
        nodes: [
          { id: 'n2', urn: 'media:enc=utf8;fmt=json;record', title: 'JSON Record' },
          { id: 'n3', urn: 'media:enc=utf8;fmt=csv;list;record', title: 'CSV Rows' },
        ],
        edges: [payloadEdge('edge_1', 'cap:in="media:enc=utf8;fmt=json;record";convert-format;out="media:enc=utf8;fmt=csv;list;record"', 'Convert Format',
          [{ cap_arg_media_urn: 'media:enc=utf8;fmt=json;record', arg_name: 'input', source_node: 'n2' }],
          [{ output_media_urn: 'media:enc=utf8;fmt=csv;list;record', output_name: 'output', node: 'n3' }])],
        input_anchor_nodes: ['n2'],
        output_anchor_nodes: ['n3'],
      },
    ],
  };
  const built = rendererBuildResolvedMachineGraphData(payload);
  assertEqual(built.nodes.length, 6, 'four data nodes and two steps');
  assertEqual(built.edges.length, 4, 'two edges per strand');
  const idToStrand = {};
  for (const n of built.nodes) idToStrand[n.data.id] = n.data.strandIndex;
  assertEqual(JSON.stringify([idToStrand.n0, idToStrand.n1, idToStrand['machine-step-0']]), '[0,0,0]', 'strand 0');
  assertEqual(JSON.stringify([idToStrand.n2, idToStrand.n3, idToStrand['machine-step-1']]), '[1,1,1]', 'strand 1');
}

// TEST6521: Renderer build resolved machine graph data duplicate node id across strands fails hard
function test6521_Renderer_buildResolvedMachineGraphData_duplicateNodeIdAcrossStrandsFailsHard() {
  const payload = {
    strands: [
      { nodes: [{ id: 'n0', urn: 'media:document;ext=pdf', title: 'PDF' }], edges: [], input_anchor_nodes: ['n0'], output_anchor_nodes: ['n0'] },
      { nodes: [{ id: 'n0', urn: 'media:ext=html', title: 'HTML' }], edges: [], input_anchor_nodes: ['n0'], output_anchor_nodes: ['n0'] },
    ],
  };
  assertRefuses(() => rendererBuildResolvedMachineGraphData(payload), /duplicate node id "n0"/, 'one id in two strands');
}

// TEST6522: the validator refuses a payload missing a field, a binding fed by
// both a node and a constant or by neither, a node reference that is no node
// of the strand, a policy outside its range — and accepts what a library
// writes.
function test6522_Renderer_validateResolvedMachinePayload_rejectsMissingFields() {
  const strandWith = (edge, nodes = [{ id: 'n0', urn: 'media:x', title: 'X' }, { id: 'n1', urn: 'media:y', title: 'Y' }]) =>
    ({ strands: [{ nodes, edges: [edge], input_anchor_nodes: ['n0'], output_anchor_nodes: ['n1'] }] });
  const binding = { cap_arg_media_urn: 'media:x', arg_name: 'input', source_node: 'n0' };
  const output = { output_media_urn: 'media:y', output_name: 'output', node: 'n1' };
  const edge = extra => payloadEdge('edge_0', 'cap:in=media:x;op;out=media:y', 'Op', [binding], [output], extra);
  rendererValidateResolvedMachinePayload(strandWith(edge({})));
  const cases = [
    [{ strands: 'not-an-array' }, /strands must be an array/],
    [{ strands: [{ nodes: [], edges: [], input_anchor_nodes: [] }] }, /output_anchor_nodes must be an array/],
    [{ strands: [{ nodes: [{ id: 'n0' }], edges: [], input_anchor_nodes: [], output_anchor_nodes: [] }] }, /urn must be a non-empty string/],
    [strandWith(edge({ assignment: [{ cap_arg_media_urn: 'media:x', arg_name: 'input' }] })), /exactly one of source_node and constant/],
    [strandWith(edge({ assignment: [{ ...binding, constant: 1 }] })), /exactly one of source_node and constant/],
    [strandWith(edge({ assignment: [{ cap_arg_media_urn: 'media:x', source_node: 'n0' }] })), /arg_name/],
    [strandWith(edge({ assignment: [{ ...binding, source_node: 'n9' }] })), /"n9", which is no node of the strand/],
    [strandWith(edge({ outputs: [{ ...output, node: 'n9' }] })), /"n9", which is no node of the strand/],
    [strandWith(edge({ outputs: [{ output_media_urn: 'media:y', node: 'n1' }] })), /output_name/],
    [strandWith(edge({ target_node: 'n1', outputs: undefined })), /outputs must be an array/],
    [strandWith(edge({ retry: -1 })), /retry must be a whole number/],
    [strandWith(edge({ retry: 1.5 })), /retry must be a whole number/],
    [strandWith(edge({ on_error: 'ignore' })), /on_error must be "fail" or "absent"/],
    [strandWith(edge({ included_as: undefined })), /included_as must be an array/],
    [strandWith(edge({ title: '' })), /title must be a non-empty string/],
  ];
  for (const [payload, pattern] of cases) {
    assertRefuses(() => rendererValidateResolvedMachinePayload(payload), pattern, JSON.stringify(payload).slice(0, 120));
  }
}

// TEST12839: what the library writes, the renderer draws: a machine with a
// constant, two outputs, a step that maps and a policy, written as a render
// payload and built into a graph.
function test12839_rendererDrawsTheLibrarysMachinePayload() {
  const series = 'media:enc=utf8;fmt=json;list;record;time-series';
  const residuals = 'media:enc=utf8;fmt=json;list;record;residual';
  const comparison = 'media:comparison;enc=utf8;fmt=json;record';
  const definitions = new CapDefinitions().addCaps([
    capOf(`cap:in="${series}";compare;out="${comparison}"`, 'Compare', [
      new CapArg(series, 'series', true, [new ArgSource({ stdin: series })]),
      new CapArg('media:integer;window', 'window', false, [new ArgSource({ cli_flag: '--window' })]),
    ], [new CapOutput(residuals, 'residuals', '', { is_sequence: true }), new CapOutput(comparison, 'comparison', '')]),
    capOf(`cap:in="${residuals}";score;out="media:numeric;score"`, 'Score',
      [new CapArg(residuals, 'row', true, [new ArgSource({ stdin: residuals })])],
      [new CapOutput('media:numeric;score', 'score', '')]),
  ]).addMediaDefs([series, residuals, comparison, 'media:numeric;score', 'media:integer;window'].map(urn =>
    new MediaDef('application/json', null, null, `title of ${urn}`, null, urn)));
  const machine = parseMachine(`[compare cap:in="${series}";compare;out="${comparison}"]` +
    `[score cap:in="${residuals}";score;out="media:numeric;score"]` +
    '[(path, window=20) -> compare{retry=1} -> (c, residuals=res)][res -> score -> s]', definitions);
  const built = rendererBuildResolvedMachineGraphData(JSON.parse(machine.toRenderPayloadJson(definitions)));
  assertEqual(built.nodes.filter(n => n.classes.startsWith('machine-step')).length, 2, 'two steps');
  assertEqual(built.nodes.filter(n => n.classes === 'machine-constant').length, 1, 'one constant');
  assertEqual(JSON.stringify(drawnEdges(built).sort()), JSON.stringify([
    'machine-constant-0->machine-step-0:window',
    'machine-step-0->n1:comparison',
    'machine-step-0->n2:residuals',
    'machine-step-1->n3:score',
    'n0->machine-step-0:series',
    'n2->machine-step-1:row',
  ]), 'every binding and output, nodes named as the canonical walk meets them');
  const score = built.nodes.find(n => n.data.label === 'Score');
  assert(score.classes.indexOf('machine-step-loop') >= 0, 'the step that maps is drawn as one');
  assert(built.nodes.find(n => n.data.label === 'Compare\n{retry=1}'), 'the policy is drawn');
}

// ============================================================================
// CapKind classifier tests (test1800–test1805)
//
// Mirrored across every language port (Rust, Go, Python, Swift/ObjC,
// JS) under the SAME numbers. Any divergence is a wire-level
// inconsistency — the kind taxonomy is part of the protocol's public
// surface, not a per-port detail.
// ============================================================================

// TEST1800: Identity classifier — and only explicit effect=none qualifies.
function test1800_kindIdentityOnlyForBareCap() {
  const identity = CapUrn.fromString('cap:effect=none');
  assertEqual(identity.kind(), CapKind.IDENTITY, 'cap:effect=none should be Identity');

  for (const spelling of [
    'cap:in=media:;out=media:;effect=none',
    'cap:effect=none;in=*;out=*',
    'cap:effect=none;in=media:',
    'cap:effect=none;out=media:',
  ]) {
    const cap = CapUrn.fromString(spelling);
    assertEqual(cap.kind(), CapKind.IDENTITY,
      `${spelling} should classify as Identity`);
  }

  assertThrows(
    () => CapUrn.fromString('cap:'),
    ErrorCodes.ILLEGAL_DECLARATION,
    'bare cap must be rejected as inadmissible'
  );

  const withOp = CapUrn.fromString('cap:passthrough');
  assertEqual(withOp.kind(), CapKind.TRANSFORM,
    'cap:passthrough specifies the operation axis — not Identity');
}

// TEST1801: Source classifier — in=media:void, out non-void.
function test1801_kindSourceWhenInputIsVoid() {
  const warm = CapUrn.fromString('cap:in=media:void;out="media:model-artifact";warm');
  assertEqual(warm.kind(), CapKind.SOURCE, 'warm cap is a Source');

  const gen = CapUrn.fromString('cap:in=media:void;out="media:enc=utf8"');
  assertEqual(gen.kind(), CapKind.SOURCE, 'in=void with concrete out is a Source');
}

// TEST1802: Sink classifier — out=media:void, in non-void.
function test1802_kindSinkWhenOutputIsVoid() {
  const discard = CapUrn.fromString('cap:discard;in=media:;out=media:void');
  assertEqual(discard.kind(), CapKind.SINK, 'discard cap is a Sink');

  const log = CapUrn.fromString('cap:in="media:enc=utf8;fmt=json";log;out=media:void');
  assertEqual(log.kind(), CapKind.SINK, 'log cap is a Sink');
}

// TEST1803: Effect classifier — both sides void. Reads as `() → ()`.
function test1803_kindEffectWhenBothSidesVoid() {
  const ping = CapUrn.fromString('cap:in=media:void;out=media:void;ping');
  assertEqual(ping.kind(), CapKind.EFFECT, 'ping is an Effect');

  const bare = CapUrn.fromString('cap:in=media:void;out=media:void');
  assertEqual(bare.kind(), CapKind.EFFECT,
    'in=void;out=void with empty y is still an Effect');
}

// TEST1804: Transform classifier — at least one side non-void, and the cap is not the bare identity. The default kind for ordinary data-processing caps.
function test1804_kindTransformForNormalDataProcessors() {
  const extract = CapUrn.fromString('cap:extract;in="media:document;ext=pdf";out="media:enc=utf8;record"');
  assertEqual(extract.kind(), CapKind.TRANSFORM, 'extract is a Transform');

  const labeled = CapUrn.fromString('cap:passthrough;in=media:;out=media:');
  assertEqual(labeled.kind(), CapKind.TRANSFORM,
    'fully generic in/out with a tag is a Transform, not Identity');
}

// TEST1810: media:void is atomic — refinements are parse errors. Mirrored across every language port (Rust, Go, Python, Swift/ObjC, JS) under the SAME number. Any divergence is a wire-level inconsistency — the unit type's atomicity is part of the protocol's deepest layer, not a per-port detail. The bare `media:void` parses successfully; any combination with another tag (marker or key=value) MUST fail with VoidNotAtomic. This forecloses a fake taxonomy of unit values; reasons or labels for *why* void is used belong on the cap URN's non-directional tags or in cap args.
function test1810_mediaVoidIsAtomic() {
  // Bare void: must parse successfully.
  const bare = MediaUrn.fromString('media:void');
  assert(bare.isVoid(), 'bare media:void must parse — it is the unit type');

  const badInputs = [
    'media:void;text',
    'media:void;pdf',
    'media:void;audio',
    'media:void;reason=warmup',
    'media:void;heartbeat',
    'media:void;manual',
    // Order must not matter — the parser canonicalizes tags.
    'media:warmup;void',
    'media:reason=foo;void',
  ];

  for (const input of badInputs) {
    let threw = false;
    let code = null;
    try {
      MediaUrn.fromString(input);
    } catch (e) {
      threw = true;
      code = e.code;
    }
    assert(threw, `${input}: expected parse error, but parsed successfully`);
    assertEqual(code, MediaUrnErrorCodes.VOID_NOT_ATOMIC,
      `${input}: expected VOID_NOT_ATOMIC error code`);
  }
}

// TEST1811: atomicity belongs to the void marker alone. media:void;enc=utf8 is refused with VoidNotAtomic, naming enc; media:!void;enc=utf8 (must not be void) and media:?void;enc=utf8 (void left open) name void without the marker, so each parses as an ordinary media URN that is not void.
function test1811_voidAtomicityReadsTheMarker() {
  let error = null;
  try {
    MediaUrn.fromString('media:void;enc=utf8');
  } catch (e) {
    error = e;
  }
  assert(error !== null, 'media:void;enc=utf8: expected parse error, but parsed successfully');
  assertEqual(error.code, MediaUrnErrorCodes.VOID_NOT_ATOMIC, 'media:void;enc=utf8: expected VOID_NOT_ATOMIC');
  assert(error.message.includes('extra tag(s): enc.'), `media:void;enc=utf8: names enc, got ${error.message}`);

  for (const input of ['media:!void;enc=utf8', 'media:?void;enc=utf8']) {
    const urn = MediaUrn.fromString(input);
    assert(!urn.isVoid(), `${input} is not void`);
    assertEqual(urn.exactValue('enc'), 'utf8', `${input} keeps its other tags`);
  }
}

// TEST1812: every marker predicate reads its marker, never the key's presence. For each marker x, the predicate is true for media:x and false for media:!x (must not have x) and media:?x (x left open); the negated predicates (is_scalar, is_opaque) are the reverse. JS alone has isCollection, which is covered too.
function test1812_markerPredicatesReadTheMarker() {
  const predicates = [
    ['list', (u) => u.isList()],
    ['record', (u) => u.isRecord()],
    ['image', (u) => u.isImage()],
    ['audio', (u) => u.isAudio()],
    ['video', (u) => u.isVideo()],
    ['numeric', (u) => u.isNumeric()],
    ['bool', (u) => u.isBool()],
    ['void', (u) => u.isVoid()],
    ['file-path', (u) => u.isFilePath()],
    ['live', (u) => u.isLiveFeed()],
    ['collection', (u) => u.isCollection()],
  ];
  for (const [marker, predicate] of predicates) {
    assert(predicate(MediaUrn.fromString(`media:${marker}`)), `media:${marker}`);
    assert(!predicate(MediaUrn.fromString(`media:!${marker}`)), `media:!${marker}`);
    assert(!predicate(MediaUrn.fromString(`media:?${marker}`)), `media:?${marker}`);
  }
  for (const [marker, predicate] of [['list', (u) => u.isScalar()], ['record', (u) => u.isOpaque()]]) {
    assert(!predicate(MediaUrn.fromString(`media:${marker}`)), `media:${marker}`);
    assert(predicate(MediaUrn.fromString(`media:!${marker}`)), `media:!${marker}`);
    assert(predicate(MediaUrn.fromString(`media:?${marker}`)), `media:?${marker}`);
  }
}

// TEST1805: Kind is invariant under canonicalization. The same morphism written in many surface forms must classify the same way once parsed. This pins the rule that kind is a property of the cap as a structured object, not of any particular spelling.
function test1805_kindInvariantUnderCanonicalSpellings() {
  const cases = [
    { a: 'cap:effect=none', b: 'cap:in=media:;out=media:;effect=none', expected: CapKind.IDENTITY },
    {
      a: 'cap:extract;in="media:document;ext=pdf";out="media:enc=utf8"',
      b: 'cap:extract;in="media:document;ext=pdf";out="media:enc=utf8"',
      expected: CapKind.TRANSFORM,
    },
    {
      a: 'cap:in=media:void;out="media:enc=utf8";warm',
      b: 'cap:warm;out="media:enc=utf8";in=media:void',
      expected: CapKind.SOURCE,
    },
  ];

  for (const { a, b, expected } of cases) {
    const kindA = CapUrn.fromString(a).kind();
    const kindB = CapUrn.fromString(b).kind();
    assertEqual(kindA, expected, `${a} should classify as ${expected}`);
    assertEqual(kindB, expected, `${b} should classify as ${expected}`);
    assertEqual(kindA, kindB,
      `${a} and ${b} parse to the same cap and must classify identically`);
  }
}

// ============================================================================
// Truth-table specificity tests (test1820–test1824)
//
// Mirrored across every language port (Rust, Go, Python, Swift/ObjC,
// JS) under the SAME numbers. Specificity must be the truth-table
// sum across all three axes using the six-form ladder:
//
//   ?x or missing     -> 0   (no constraint)
//   x?=v              -> 1   (absent OR not v)
//   x (=x=*) marker   -> 2   (must-have-any)
//   x!=v              -> 3   (present and not v)
//   x=v exact         -> 4   (must-have-this-value)
//   !x                -> 5   (must-not-have)
// ============================================================================

// TEST1820: A `?`-valued cap-tag scores 0. Same as missing.
function test1820_specificityQuestionIsZero() {
  const bare = CapUrn.fromString('cap:?effect');
  assertEqual(bare.specificity(), 0, 'cap:?effect must score 0 (fully unconstrained request)');

  const withQ = CapUrn.fromString('cap:?target');
  assertEqual(withQ.specificity(), 0,
    '?x must score 0 (explicit no-constraint, same as missing)');
}

// TEST1821: A `!`-valued cap-tag scores 5 (top of negative chain).
function test1821_specificityMustNotHaveIsFive() {
  const cap = CapUrn.fromString('cap:!constrained');
  assertEqual(cap.specificity(), 5,
    '!constrained (must-not-have) must score 5');
}

// TEST1822: A `*`-valued cap-tag (including bare markers) scores 2.
function test1822_specificityMustHaveAnyIsTwo() {
  const bareMarker = CapUrn.fromString('cap:extract');
  assertEqual(bareMarker.specificity(), 2,
    'bare `extract` parses as extract=* (must-have-any) and scores 2');

  const explicitStar = CapUrn.fromString('cap:extract=*');
  assertEqual(explicitStar.specificity(), 2,
    'explicit key=* must score 2 (same as bare marker)');

  assertEqual(bareMarker.specificity(), explicitStar.specificity(),
    'bare marker and explicit key=* are the same form and must score identically');
}

// TEST1823: An exact-valued cap-tag scores 4.
function test1823_specificityExactValueIsFour() {
  const cap = CapUrn.fromString('cap:target=metadata');
  assertEqual(cap.specificity(), 4,
    'target=metadata (exact value) must score 4');
}

// TEST1824: All six forms compose additively on a single cap. This pins the truth-table sum across the y axis as a whole.
function test1824_specificityCombinedYAxis() {
  const cap = CapUrn.fromString('cap:!constrained;?target;extract;stage!=alpha;target2=metadata;ver?=draft');
  assertEqual(cap.specificity(), 15,
    'y combining all six forms (0+1+2+3+4+5) must sum to 15');
}

// ============================================================================
// Six-form canonicalization tests (test1830–test1835).
// ============================================================================

// TEST1830: ?x ≡ x? ≡ x=? all canonicalize to ?x.
function test1830_canonicalizeNoConstraint() {
  const canonical = 'cap:?x';
  for (const input of ['cap:?x', 'cap:x?', 'cap:x=?']) {
    const cap = CapUrn.fromString(input);
    assertEqual(cap.toString(), canonical,
      `input ${input} must canonicalize to ${canonical}`);
  }
}

// TEST1831: ?x=v, x?=v and x=?v all canonicalize to x?=v; a quoted x="?v" is the exact value ?v.
function test1831_canonicalizeAbsentOrNotValue() {
  const canonical = 'cap:x?=foo';
  for (const input of ['cap:?x=foo', 'cap:x?=foo', 'cap:x=?foo']) {
    const cap = CapUrn.fromString(input);
    assertEqual(cap.toString(), canonical,
      `input ${input} must canonicalize to ${canonical}`);
  }

  // A quoted value is literal: the exact value `?foo`.
  const literal = CapUrn.fromString('cap:x="?foo"');
  assertEqual(literal.toString(), 'cap:x="?foo"');
  assertEqual(literal.exactValue('x'), '?foo');
}

// TEST1832: x ≡ x=* both canonicalize to bare x.
function test1832_canonicalizeMustHaveAny() {
  const canonical = 'cap:x';
  for (const input of ['cap:x', 'cap:x=*']) {
    const cap = CapUrn.fromString(input);
    assertEqual(cap.toString(), canonical,
      `input ${input} must canonicalize to ${canonical}`);
  }
}

// TEST1833: !x=v, x!=v and x=!v all canonicalize to x!=v; a quoted x="!v" is the exact value !v.
function test1833_canonicalizePresentNotValue() {
  const canonical = 'cap:x!=foo';
  for (const input of ['cap:!x=foo', 'cap:x!=foo', 'cap:x=!foo']) {
    const cap = CapUrn.fromString(input);
    assertEqual(cap.toString(), canonical,
      `input ${input} must canonicalize to ${canonical}`);
  }

  // A quoted value is literal: the exact value `!foo`.
  const literal = CapUrn.fromString('cap:x="!foo"');
  assertEqual(literal.toString(), 'cap:x="!foo"');
  assertEqual(literal.exactValue('x'), '!foo');
}

// TEST1834: x=v stays as x=v (the lone exact-value form).
function test1834_canonicalizeExactValue() {
  const cap = CapUrn.fromString('cap:x=foo');
  assertEqual(cap.toString(), 'cap:x=foo');
}

// TEST1835: !x ≡ x! ≡ x=! all canonicalize to !x.
function test1835_canonicalizeMustNotHave() {
  const canonical = 'cap:!x';
  for (const input of ['cap:!x', 'cap:x!', 'cap:x=!']) {
    const cap = CapUrn.fromString(input);
    assertEqual(cap.toString(), canonical,
      `input ${input} must canonicalize to ${canonical}`);
  }
}

// TEST7242: A resolved media definition's kind predicates read the marker: !x and ?x are not x
function test7242_mediaDefKindPredicatesReadTheMarker() {
  const def = (urn) => new MediaDef('application/octet-stream', null, null, null, null, urn);
  const predicates = {
    image: (d) => d.isImage(),
    audio: (d) => d.isAudio(),
    video: (d) => d.isVideo(),
    numeric: (d) => d.isNumeric(),
    bool: (d) => d.isBool(),
    record: (d) => d.isRecord(),
    list: (d) => d.isList(),
  };
  for (const [marker, predicate] of Object.entries(predicates)) {
    assert(predicate(def(`media:${marker}`)), `media:${marker}`);
    assert(!predicate(def(`media:!${marker}`)), `media:!${marker}`);
    assert(!predicate(def(`media:?${marker}`)), `media:?${marker}`);
  }

  // An encoding counts only where the URN guarantees one.
  assert(def('media:enc=utf8').isText(), 'enc=utf8 is text');
  assert(def('media:enc').isText(), 'enc is text');
  assert(def('media:?enc').isBinary(), '?enc is binary');
  assert(def('media:!enc').isBinary(), '!enc is binary');
}

// TEST6759: new CapUrn and fromTags read direction tags as parsing does: * is media:, an empty spec is refused, and a cap-tag map naming a structural key is refused
function test6759_constructorsNormalizeDirectionsLikeParsing() {
  const made = new CapUrn('*', 'media:record', CapEffect.DECLARED, { op: Constraint.present() });
  assert(made.equals(CapUrn.fromString('cap:op;out=media:record')), 'new CapUrn reads * as media:');

  const fromTags = CapUrn.fromTags({ op: Constraint.present(), in: Constraint.present(), out: Constraint.present() });
  assert(fromTags.equals(CapUrn.fromString('cap:in=*;op;out=*')), 'fromTags reads the marker as media:');

  assertThrows(
    () => new CapUrn('', 'media:record', CapEffect.DECLARED, { op: Constraint.present() }),
    ErrorCodes.INVALID_IN_SPEC,
    'an empty input spec is refused'
  );
  assertThrows(
    () => new CapUrn('media:pdf', 'media:record', CapEffect.DECLARED, { op: Constraint.present(), in: Constraint.exact('media:pdf') }),
    ErrorCodes.INVALID_TAG_FORMAT,
    'a cap-tag map naming in is refused'
  );
}

// TEST6760: A quoted * in a direction tag and a quoted ? as the effect are literal values, which a cap refuses
function test6760_quotedStructuralSigilsAreLiteral() {
  assertThrows(() => CapUrn.fromString('cap:in="*";op'), ErrorCodes.INVALID_IN_SPEC, 'a quoted * is no media URN');
  assertThrows(() => CapUrn.fromString('cap:effect="?";op'), ErrorCodes.INVALID_EFFECT, 'a quoted ? is no effect');
  // Unquoted, they are the marker and the unconstrained effect.
  assertEqual(CapUrn.fromString('cap:in=*;op').getInSpec(), 'media:', 'in=* is media:');
  assertEqual(CapUrn.fromString('cap:effect=?;op').getEffect(), CapEffect.ANY, 'effect=? is unconstrained');
}

// TEST6761: A missing direction and a direction that is no media URN say what the validation rules say
function test6761_cu1Cu2Messages() {
  assertThrowsMessage(() => new CapUrnBuilder().outSpec('media:').build(), "Cap URN requires 'in' tag", 'missing in');
  assertThrowsMessage(() => new CapUrnBuilder().inSpec('media:').build(), "Cap URN requires 'out' tag", 'missing out');
  assertThrowsMessage(
    () => CapUrn.fromString('cap:in=invalid;op'),
    "Invalid 'in' media URN: invalid. Must start with 'media:' or be '*'",
    'in is no media URN'
  );
  let notParsing = null;
  try {
    CapUrn.fromString('cap:in="media:void;x";op');
  } catch (e) {
    notParsing = e;
  }
  assert(notParsing instanceof CapUrnError, 'a media URN that does not parse is refused');
  assert(notParsing.message.startsWith("Invalid 'in' media URN: media:void;x: "), notParsing.message);
  assertThrowsMessage(
    () => CapUrn.fromString('cap:op;out=invalid'),
    "Invalid 'out' media URN: invalid. Must start with 'media:' or be '*'",
    'out is no media URN'
  );
}

// TEST6762: Every surface form the cap URN docs give canonicalizes to the canonical form they give, which reads back as itself
function test6762_documentedCanonicalForms() {
  const pairs = [
    ['cap:test', 'cap:test'],
    ['cap:in=media:;test;out=media:', 'cap:test'],
    ['cap:in=*;test;out=*', 'cap:test'],
    ['cap:in=media:pdf;extract;out=media:record', 'cap:extract;in=media:pdf;out=media:record'],
    ['cap:in=media:;out=media:;effect=none', 'cap:effect=none'],
    ['cap:effect=none', 'cap:effect=none'],
    ['cap:extract;in="media:document;ext=pdf";out=media:record', 'cap:extract;in="media:document;ext=pdf";out=media:record'],
    ['cap:in="media:enc=utf8";out="media:enc=utf8;fmt=json;record";prompt', 'cap:in="media:enc=utf8";out="media:enc=utf8;fmt=json;record";prompt'],
    ['cap:in=media:;out=media:;transform', 'cap:transform'],
    ['cap:in="media:document;ext=pdf";extract;out="media:record"', 'cap:extract;in="media:document;ext=pdf";out=media:record'],
    ['cap:in=media:;generate;out="media:enc=utf8"', 'cap:generate;out="media:enc=utf8"'],
  ];
  for (const [surface, canonical] of pairs) {
    const cap = CapUrn.fromString(surface);
    assertEqual(cap.toString(), canonical, surface);
    assert(CapUrn.fromString(canonical).equals(cap), `${canonical} reads back`);
  }

  assertThrows(
    () => CapUrn.fromString('cap:effect=none;in="media:document;ext=pdf";out="media:enc=utf8"'),
    ErrorCodes.ILLEGAL_DECLARATION,
    'the illegal effect=none example is refused'
  );

  // The accessor example: the direction specs and the kind.
  const cap = CapUrn.fromString('cap:extract;in="media:document;ext=pdf";out=media:record');
  assertEqual(cap.getInSpec(), 'media:document;ext=pdf', 'the input');
  assertEqual(cap.getOutSpec(), 'media:record', 'the output');
  assert(cap.hasMarkerTag('extract'), 'the extract marker');
  assertEqual(cap.kind(), CapKind.TRANSFORM, 'a transform');
}

// TEST7410: A concrete cap specializes an abstract cap when it serves the abstract cap read as a call on the input both take, with any effect: a pass-through that takes anything, a patch converter and a converter that takes anything specialize an image umbrella; a converter from JPEG does not specialize an umbrella over PNG
function test7410_specializesOnTheInputBothTakeWithAnyEffect() {
  const p = (s) => CapUrn.fromString(s);
  const umbrella = p('cap:convert-image;in=media:image;out=media:image');
  for (const concrete of [
    'cap:convert-image;effect=none;in=media:;out=media:',
    'cap:convert-image;effect=patch;in=media:image;out="media:ext=png;image"',
    'cap:convert-image;in=media:;out=media:image',
  ]) {
    assert(p(concrete).specializes(umbrella), `${concrete} specializes ${umbrella}`);
  }
  const pngUmbrella = p('cap:convert-image;in="media:ext=png;image";out=media:image');
  const fromJpeg = p('cap:convert-image;in="media:ext=jpeg;image";out=media:image');
  assert(!fromJpeg.specializes(pngUmbrella), 'they share no input');
  // The umbrella's own call, with the pass-through's input, asks for the
  // effect the umbrella writes, which the pass-through does not have.
  const passThrough = p('cap:convert-image;effect=none;in=media:;out=media:');
  assert(!passThrough.isDispatchable(umbrella.withInSpec('media:')), 'the umbrella\'s own call is not served');
}

// TEST6763: The ranking docs' worked examples hold: each candidate's specificity, that it serves the request, the order find_all_matches gives and the choice select makes
function test6763_documentedRankingExamples() {
  const p = (s) => CapUrn.fromString(s);
  const same = (actual, expected, message) => {
    assertEqual(actual.length, expected.length, message);
    actual.forEach((cap, i) => assert(cap === expected[i], `${message}: position ${i}`));
  };

  // Exact match preferred.
  let request = p('cap:extract;in=media:pdf;out=media:record');
  let a = p('cap:extract;in=media:pdf;out=media:record');
  let b = p('cap:extract;in=media:pdf;out=media:record;v=2');
  let c = p('cap:extract;out=media:record');
  assertEqual(request.specificity(), 20202, 'the request');
  assertEqual([a, b, c].map((cap) => cap.specificity()).join(','), '20202,20206,20002', 'the candidates');
  let caps = [c, b, a];
  assert(caps.every((cap) => cap.isDispatchable(request)), 'every candidate serves');
  same(CapMatcher.findAllMatches(caps, request), [a, b, c], 'exact first');
  assertEqual(CapUrn.select(caps, request), 2, 'the exact match is chosen');

  // Refinement when no exact match.
  request = p('cap:convert;in=media:image;out=media:image');
  a = p('cap:convert;in=media:image;out="media:ext=png;image"');
  b = p('cap:convert;in=media:image;out="media:ext=jpeg;image"');
  c = p('cap:convert;in=media:image;out=media:image');
  assertEqual(request.specificity(), 20202, 'the request');
  assertEqual([a, b, c].map((cap) => cap.specificity()).join(','), '60202,60202,20202', 'the candidates');
  caps = [a, b, c];
  assert(caps.every((cap) => cap.isDispatchable(request)), 'every candidate serves');
  assert(!p('cap:convert;in=media:pdf;out=media:image').isDispatchable(request),
    'a cap that takes only PDFs does not serve a request that sends any image');
  same(CapMatcher.findAllMatches(caps, request), [c, a, b], 'the exact match, then the refinements in order');
  assertEqual(CapUrn.select(caps, request), 2, 'the exact match is chosen');
  // Without C, A and B tie, and the first in the list is chosen.
  assertEqual(CapUrn.select([a, b], request), 0, 'a tie goes to the first');
  assertEqual(CapUrn.select([b, a], request), 0, 'a tie goes to the first');

  // Fallback only.
  request = p('cap:extract;format=json;in="media:pdf;v=2.0";out=media:record');
  a = p('cap:extract;format=json;in=media:pdf;out=media:record');
  b = p('cap:extract;format=json;out=media:record');
  assertEqual(request.specificity(), 20606, 'the request');
  assertEqual([a, b].map((cap) => cap.specificity()).join(','), '20206,20006', 'the candidates');
  caps = [b, a];
  assert(caps.every((cap) => cap.isDispatchable(request)), 'every candidate serves');
  same(CapMatcher.findAllMatches(caps, request), [a, b], 'the nearest fallback first');
  assertEqual(CapUrn.select(caps, request), 1, 'the nearest fallback is chosen');
}

// TEST1842: Full 6×6 truth table.
function test1842_truthTableFullCrossProduct() {
  const forms = ['', '?x', 'x?=v', 'x', 'x!=v', 'x=v', '!x'];
  // Each form means the set of states it allows; the cap fits when, key by
  // key, its set lies inside the pattern's (capdag/formal,
  // `tagMatch_iff_allows`). The cap's own tags are complete, so a key it does
  // not mention it does not have: its "missing" row is the row of `!x`
  // (`Constraint.closed`), not of "anything". `?x` promises nothing, and `x`
  // promises presence, not a value.
  // miss   ?x    x?=v   x      x!=v   x=v    !x
  const expected = [
    [true,  true, true,  false, false, false, true ], // missing
    [true,  true, false, false, false, false, false], // ?x
    [true,  true, true,  false, false, false, false], // x?=v
    [true,  true, false, true,  false, false, false], // x
    [true,  true, true,  true,  true,  false, false], // x!=v
    [true,  true, false, true,  false, true,  false], // x=v
    [true,  true, true,  false, false, false, true ], // !x
  ];
  for (let i = 0; i < forms.length; i++) {
    for (let j = 0; j < forms.length; j++) {
      const instForm = forms[i];
      const pattForm = forms[j];
      const instStr = instForm === '' ? 'cap:base' : 'cap:base;' + instForm;
      const pattStr = pattForm === '' ? 'cap:base' : 'cap:base;' + pattForm;
      const inst = CapUrn.fromString(instStr);
      const patt = CapUrn.fromString(pattStr);
      const actual = patt.accepts(inst);
      assertEqual(actual, expected[i][j],
        `cell (inst=${instForm}, patt=${pattForm}) expected ${expected[i][j]} got ${actual}`);
    }
  }
}

// TEST6734: Invalid qualifier combinations must be rejected.
function test6734_rejectInvalidCombinations() {
  const invalid = [
    'cap:?x?=v', 'cap:!x!=v', 'cap:?!x', 'cap:!?x',
    'cap:?x=*', 'cap:!x=*',
    'cap:?x=?', 'cap:?x=!', 'cap:!x=?', 'cap:!x=!',
    'cap:?', 'cap:!',
  ];
  for (const input of invalid) {
    let threw = false;
    try { CapUrn.fromString(input); } catch (_e) { threw = true; }
    assert(threw, `input ${input} must be rejected`);
  }
}

// TEST6735: out-axis difference dominates combined in+y differences.
function test6735_axisWeightingOutDominates() {
  const bigOut = CapUrn.fromString('cap:in=media:;out="media:enc=utf8;record"');
  const bigInAndY = CapUrn.fromString(
    'cap:in="media:document;ext=pdf";out=media:record;!constrained;?target;extract;stage!=alpha;target2=metadata;ver?=draft'
  );
  assert(bigOut.specificity() > bigInAndY.specificity(),
    'out-axis difference must dominate combined in+y differences');
}

// TEST1845: With equal out-axis, in-axis dominates over y-axis.
function test1845_axisWeightingInDominatesY() {
  const bigIn = CapUrn.fromString('cap:in="media:document;ext=pdf";out=media:record');
  const bigY = CapUrn.fromString(
    'cap:in=media:;out=media:record;!constrained;?target;extract;stage!=alpha;target2=metadata;ver?=draft'
  );
  assert(bigIn.specificity() > bigY.specificity(),
    'in-axis difference must dominate y-axis');
}

// TEST6736: Decoded layout — 10000*out + 100*in + y.
function test6736_axisWeightingDecodedLayout() {
  const cap = CapUrn.fromString('cap:in="media:a;b";out="media:a;b;c;d";extract');
  // out=4 markers (8), in=2 markers (4), y=1 marker (2)
  // 10000*8 + 100*4 + 2 = 80402
  assertEqual(cap.specificity(), 10000*8 + 100*4 + 2);
}

// ============================================================================
// Cap.version round-trip tests: TEST8509, TEST1848
// ============================================================================

// TEST8509: Cap with version=0 round-trips with no `version` key on wire
function test8509_capVersionZeroOmittedOnWire() {
  const urn = CapUrn.fromString('cap:in="media:void";test-op;out="media:enc=utf8;record"');
  const cap = new Cap(urn, 'Test Cap', ['test-op']);
  // version defaults to 0
  assertEqual(cap.version, 0, 'Default version should be 0');
  const json = cap.toJSON();
  assert(!('version' in json), 'version=0 must not appear on wire');
  const restored = Cap.fromJSON(json);
  assertEqual(restored.version, 0, 'Restored version must be 0');
}

// TEST1848: Cap with version=N round-trips with `version: N` on wire
function test1848_capVersionNonZeroOnWire() {
  const urn = CapUrn.fromString('cap:in="media:void";versioned-op;out="media:enc=utf8;record"');
  const cap = new Cap(urn, 'Versioned Cap', ['versioned-op']);
  cap.version = 42;
  const json = cap.toJSON();
  assert('version' in json, 'version!=0 must appear on wire');
  assertEqual(json.version, 42, 'Wire version must equal 42');
  const restored = Cap.fromJSON(json);
  assertEqual(restored.version, 42, 'Restored version must equal 42');
}

// ===========================================================================
// Shared parity tests 7100-7104: CapArg.streamUrn / CapArg.isMainInput.
// Same substantive assertions in every capdag mirror (rust, go, js, objc, py).
// ===========================================================================

// TEST7100: streamUrn() returns the stdin source's URN when it differs from the declared slot media_urn — the stdin URN, not the slot URN, is what the runtime demuxes the arg's input stream by.
function test7100_streamUrnReturnsStdinSourceUrnWhenItDiffersFromSlotUrn() {
  const arg = new CapArg(
    'media:enc=utf8;file-path', 'enc',
    true,
    [new ArgSource({ stdin: 'media:document;ext=pdf;pdf-stream' })]
  );
  assertEqual(arg.streamUrn(), 'media:document;ext=pdf;pdf-stream',
    'streamUrn must return the stdin source URN');
  assert(arg.streamUrn() !== arg.media_urn,
    'stream URN must differ from the declared slot media_urn here');
}

// TEST7101: streamUrn() falls back to the declared slot media_urn when the arg declares no stdin source — a producer-fed arg may be delivered by its declared URN without ever appearing on stdin.
function test7101_streamUrnFallsBackToDeclaredMediaUrnWithoutStdinSource() {
  const arg = new CapArg(
    'media:enc=utf8;system-prompt', 'enc',
    true,
    [new ArgSource({ cli_flag: '--system-prompt' })]
  );
  assertEqual(arg.streamUrn(), 'media:enc=utf8;system-prompt',
    'streamUrn must fall back to the declared media_urn');
}

// TEST7102: isMainInput() is true when the stdin URN is order-theoretically EQUIVALENT to the cap's in= spec even when the two strings list their tags in a different order — the comparison is the MediaUrn equivalence predicate, never a string comparison.
function test7102_isMainInputTrueOnTagOrderInsensitiveEquivalenceToInSpec() {
  const inSpec = MediaUrn.fromString('media:document;ext=pdf;pdf-stream');
  const arg = new CapArg(
    'media:enc=utf8;file-path', 'enc',
    true,
    [new ArgSource({ stdin: 'media:pdf-stream;document;ext=pdf' })] // same tags, different order
  );
  assert(arg.isMainInput(inSpec),
    'tag-order-insensitive equivalent stdin URN must be the main input');
  // The raw strings genuinely differ — proves the match is equivalence,
  // not string equality.
  assert(inSpec.toString() !== 'media:pdf-stream;document;ext=pdf',
    'raw spec strings must differ for this test to be meaningful');
}

// TEST7103: isMainInput() is false for cli_flag-only and position-only args (no stdin source means never the main input, whatever the declared slot URN says), and false when the stdin URN is not equivalent to in=.
function test7103_isMainInputFalseWithoutEquivalentStdinSource() {
  const inSpec = MediaUrn.fromString('media:document;ext=pdf;pdf-stream');

  const cliFlagOnly = new CapArg(
    'media:document;ext=pdf;pdf-stream', 'document', // slot URN even matches in= — irrelevant
    true,
    [new ArgSource({ cli_flag: '--input' })]
  );
  assert(!cliFlagOnly.isMainInput(inSpec), 'cli_flag-only arg is never the main input');

  const positionOnly = new CapArg(
    'media:document;ext=pdf;pdf-stream', 'document2',
    true,
    [new ArgSource({ position: 0 })]
  );
  assert(!positionOnly.isMainInput(inSpec), 'position-only arg is never the main input');

  const nonEquivalentStdin = new CapArg(
    'media:enc=utf8;system-prompt', 'enc',
    false,
    [new ArgSource({ stdin: 'media:enc=utf8;system-prompt' })]
  );
  assert(!nonEquivalentStdin.isMainInput(inSpec),
    'stdin URN not equivalent to in= must not be the main input');
}

// TEST7104: A realistic multi-arg cap (one stdin main input; one required, defaultless cli_flag arg; several defaulted cli_flag args): exactly one arg is the main input, and partitioning the remaining args by required-without-default vs has-default yields the expected sets.
function test7104_multiArgCapExactlyOneMainInputAndPartitionOfRest() {
  const inSpec = MediaUrn.fromString('media:document;ext=pdf;pdf-stream');

  const args = [
    new CapArg(
      'media:enc=utf8;file-path', 'enc',
      true,
      // Main input may ALSO be delivered by cli-flag; stdin is the
      // defining route.
      [new ArgSource({ stdin: 'media:pdf-stream;document;ext=pdf' }), new ArgSource({ cli_flag: '--input' })]
    ),
    new CapArg(
      'media:enc=utf8;question', 'enc2',
      true,
      [new ArgSource({ cli_flag: '--question' })]
    ),
    new CapArg(
      'media:max-tokens;numeric', 'max-tokens',
      false,
      [new ArgSource({ cli_flag: '--max-tokens' })],
      { default_value: 1024 }
    ),
    new CapArg(
      'media:numeric;temperature', 'numeric',
      false,
      [new ArgSource({ cli_flag: '--temperature' })],
      { default_value: 0.7 }
    ),
    new CapArg(
      'media:enc=utf8;system-prompt', 'enc3',
      false,
      [new ArgSource({ cli_flag: '--system-prompt' })],
      { default_value: 'You are a helpful assistant.' }
    ),
  ];

  const mainInputs = args.filter(a => a.isMainInput(inSpec)).map(a => a.media_urn);
  const rest = args.filter(a => !a.isMainInput(inSpec));
  const requiredWithoutDefault = rest
    .filter(a => a.required && a.default_value === null)
    .map(a => a.media_urn);
  const withDefault = rest
    .filter(a => a.default_value !== null)
    .map(a => a.media_urn);

  assertEqual(JSON.stringify(mainInputs),
    JSON.stringify(['media:enc=utf8;file-path']),
    'exactly one arg must be the main input');
  assertEqual(JSON.stringify(requiredWithoutDefault),
    JSON.stringify(['media:enc=utf8;question']),
    'required-without-default partition');
  assertEqual(JSON.stringify(withDefault),
    JSON.stringify([
      'media:max-tokens;numeric',
      'media:numeric;temperature',
      'media:enc=utf8;system-prompt',
    ]),
    'has-default partition');
}

// ===========================================================================
// Fabric alias tests (shared numbers 1880-1882, 1887)
//
// Shared test numbers test the same behavior, with the same method, across
// every capdag implementation. This lightweight JS mirror provides the alias
// primitives + Manifest (de)serialization; the registry-resolution tests
// (1888-1892) and notation-parser tests (1883-1886) belong to the mirrors
// that implement the full registry/resolver pipeline.
// ===========================================================================

// TEST1880: alias name normalization lowercases and accepts the allowed character class; rejects colon, whitespace, and out-of-class chars with the right error. A broken validator would let a URN-shaped or whitespace name through, or mangle a valid name.
function test1880_aliasNameNormalizationRules() {
  assertEqual(normalizeAliasName('JSONDoc'), 'jsondoc', 'lowercases');
  assertEqual(normalizeAliasName('pdf2text'), 'pdf2text', 'plain name');
  assertEqual(normalizeAliasName('my.alias-1_x'), 'my.alias-1_x', 'allowed punctuation');
  for (const bad of ['', 'pdf:text', 'my alias', 'a/b']) {
    let threw = false;
    try { normalizeAliasName(bad); } catch (_) { threw = true; }
    assert(threw, `normalizeAliasName must reject ${JSON.stringify(bad)}`);
  }
}

// TEST1980: an alias name lowercases `A`-`Z` and no other character, and
// refuses every Unicode White_Space character as whitespace: under Unicode
// case mapping KELVIN SIGN lowercases to `k`, and one implementation would
// publish a name another refuses.
function test1980_aliasNamesLowercaseOnlyAsciiLetters() {
  assertEqual(normalizeAliasName('JSONDoc'), 'jsondoc', 'A-Z lowercase');
  const refusal = (name) => {
    try {
      normalizeAliasName(name);
    } catch (error) {
      return error.message;
    }
    throw new Error(`normalizeAliasName must refuse ${JSON.stringify(name)}`);
  };
  assert(refusal(`${String.fromCodePoint(0x212A)}ind`).includes('invalid characters'), 'KELVIN SIGN is no ASCII letter');
  assert(refusal(`a${String.fromCodePoint(0xA0)}b`).includes('whitespace'), 'NO-BREAK SPACE is white space');
  assert(refusal(`a${String.fromCodePoint(0x85)}b`).includes('whitespace'), 'NEXT LINE is white space');
  assert(refusal(`a${String.fromCodePoint(0xFEFF)}b`).includes('invalid characters'), 'ZERO WIDTH NO-BREAK SPACE is not white space');
  assert(refusal(`a${String.fromCodePoint(0x1C)}b`).includes('invalid characters'), 'FILE SEPARATOR is not white space');
}

// TEST1983: a cap's default model is its model-spec argument's default, the
// value a run uses; a cap with no model-spec argument has none, and a cap that
// declares two is an error naming it. A body that still carries a stored
// `default_model_spec` is read, and the stored value is not used.
function test1983_theDefaultModelIsTheModelSpecArgumentsDefault() {
  const prompt = { media_urn: 'media:enc=utf8;text=prose', name: 'prompt', required: true, sources: [{ stdin: 'media:enc=utf8;text=prose' }] };
  const model = (name, defaultValue) => Object.assign(
    { media_urn: 'media:candle;enc=utf8;llm;model-spec', name, required: false, sources: [{ cli_flag: `--${name}` }] },
    defaultValue === undefined ? {} : { default_value: defaultValue });
  const cap = (args, extra = {}) => Cap.fromJSON(Object.assign({
    urn: 'cap:in="media:enc=utf8;text=prose";generate;out="media:enc=utf8;ext=txt;text=prose"',
    title: 'Generate', aliases: ['generate'], args,
  }, extra));

  const withDefault = cap([prompt, model('model-spec', 'hf:a/b')]);
  assertEqual(withDefault.defaultModelSpec(), 'hf:a/b', 'the model-spec argument\'s default');
  assertEqual(withDefault.modelSpecArg().name, 'model-spec', 'the model-spec argument');

  assertEqual(cap([prompt]).defaultModelSpec(), null, 'no model-spec argument, no default');
  assertEqual(cap([prompt]).modelSpecArg(), null, 'no model-spec argument');

  assertThrowsMessage(() => cap([prompt, model('model-a'), model('model-b')]).defaultModelSpec(),
    'declares two model-spec arguments', 'two model-spec arguments');

  const stored = cap([prompt], { default_model_spec: 'hf:stored/model' });
  assertEqual(stored.defaultModelSpec(), null, 'a stored default is not the cap\'s');
}

// TEST1881: URN-vs-alias detection keys purely on the presence of ':'. The whole design rests on this discriminator being exact.
function test1881_tokenUrnVsAliasDetection() {
  assert(tokenIsUrn('cap:in="media:document;ext=pdf";extract;out="media:enc=utf8"'), 'cap URN is a URN');
  assert(tokenIsUrn('media:enc=utf8;fmt=json;record'), 'media URN is a URN');
  assert(!tokenIsUrn('pdf2text'), 'bare name is not a URN');
  assert(isAliasToken('pdf2text'), 'bare name is an alias token');
  assert(!isAliasToken('media:enc=utf8'), 'media URN is not an alias token');
}

// TEST1882: alias target classification distinguishes cap from media by prefix and rejects a non-URN target. The typed-boundary enforcement in the registry depends on this.
function test1882_classifyAliasTargetByPrefix() {
  assertEqual(classifyAliasTarget('media:enc=utf8;fmt=json;record'), ALIAS_TARGET_MEDIA, 'media target');
  assertEqual(
    classifyAliasTarget('cap:effect=patch;in="media:image";name;out="media:ext=png;image"'),
    ALIAS_TARGET_CAP, 'cap target');
  assertEqual(classifyAliasTarget('not-a-urn'), null, 'non-URN target is null');
}

// TEST1887: the Manifest type round-trips an `aliases` map.
function test1887_manifestSerdeRoundTripsAliases() {
  const body = '{"version":1,"previous":0,"caps":{},"media":{},"aliases":{"pdf2text":3,"jsondoc":1},"dims":{}}';
  const m = Manifest.fromJSON(JSON.parse(body));
  assertEqual(m.aliases['pdf2text'], 3, 'pdf2text defver');
  assertEqual(m.aliases['jsondoc'], 1, 'jsondoc defver');
  const back = m.toJSON();
  assertEqual(back.aliases['pdf2text'], 3, 'round-trip pdf2text');
  assertEqual(back.aliases['jsondoc'], 1, 'round-trip jsondoc');

  // A StoredAlias round-trips its wire shape.
  const a = StoredAlias.fromJSON({ name: 'pdf2text', target: 'cap:effect=none', version: 3 });
  assertEqual(a.target, 'cap:effect=none', 'alias target');
  assertEqual(JSON.stringify(a.toJSON()), '{"name":"pdf2text","target":"cap:effect=none","version":3}', 'alias wire shape');
}

// TEST1894: selectDisplayAlias picks the SHORTEST name, ties broken
// alphabetically. This is the deterministic ordering every aliased-display
// surface relies on; a regression here silently changes which alias the whole
// UI renders.
function test1894_selectDisplayAliasOrdering() {
  // Shorter wins over longer regardless of alphabetical order.
  assertEqual(selectDisplayAlias(['png-image', 'png', 'image-png']), 'png', 'shortest wins');
  // Equal length → alphabetical (a09 < a16).
  assertEqual(selectDisplayAlias(['a16', 'a09', 'a12']), 'a09', 'tie → alphabetical');
  // Single candidate returns itself.
  assertEqual(selectDisplayAlias(['solo']), 'solo', 'single candidate');
  // Empty set → null.
  assertEqual(selectDisplayAlias([]), null, 'empty → null');
}

// TEST1895: displayAliasForUrn reverse-resolves a URN to its display alias.
// Proves: (1) the shortest-then-alphabetical winner among multiple aliases on
// the same target, (2) a NON-canonical query URN (different tag order) still
// resolves because the query is canonicalised before matching, (3) a URN with
// no alias returns null, (4) a non-URN string returns null.
function test1895_displayAliasForUrn() {
  const registry = new FabricRegistryClient('https://fabric.example', 1);
  const capTarget = CapUrn.fromString('cap:coerce;in="media:integer;numeric";out="media:enc=utf8"').toString();
  // Two aliases on the same cap target; "i2s" is shorter than "int2str".
  registry.insertCachedAliasForTest(new StoredAlias('int2str', capTarget, 1));
  registry.insertCachedAliasForTest(new StoredAlias('i2s', capTarget, 1));
  // A media alias too. Stored canonically.
  const jsonTarget = MediaUrn.fromString('media:enc=utf8;fmt=json;record').toString();
  registry.insertCachedAliasForTest(new StoredAlias('json', jsonTarget, 1));

  // Canonical query → shortest alias wins.
  assertEqual(
    registry.displayAliasForUrn('cap:coerce;in="media:integer;numeric";out="media:enc=utf8"'),
    'i2s', 'shortest cap alias wins');
  // NON-canonical query (media tags reordered) must still resolve via
  // canonicalisation.
  assertEqual(registry.displayAliasForUrn('media:record;fmt=json;enc=utf8'), 'json',
    'non-canonical media query canonicalises');
  // A real URN with no alias → null.
  assertEqual(registry.displayAliasForUrn('media:document;enc=utf8;ext=pdf'), null, 'no alias → null');
  // A non-URN (no cap:/media: prefix) → null, never a throw.
  assertEqual(registry.displayAliasForUrn('int2str'), null, 'non-URN → null');
}

// TEST1896: cachedCapAliases returns only CAP-targeted aliases as [name,
// target] pairs — media aliases are excluded. Drives the notation editor's
// registered-alias completions.
function test1896_cachedCapAliasesFiltersToCapTargets() {
  const registry = new FabricRegistryClient('https://fabric.example', 1);
  const capTarget = CapUrn.fromString('cap:coerce;in="media:integer;numeric";out="media:enc=utf8"').toString();
  registry.insertCachedAliasForTest(new StoredAlias('int2str', capTarget, 1));
  registry.insertCachedAliasForTest(new StoredAlias('json', MediaUrn.fromString('media:enc=utf8;fmt=json;record').toString(), 1));
  const capAliases = registry.cachedCapAliases();
  assertEqual(capAliases.length, 1, 'only the cap alias is returned');
  assertEqual(capAliases[0][0], 'int2str', 'pair name');
  assertEqual(capAliases[0][1], capTarget, 'pair target');
}


// ===========================================================================
// Fabric dims (shared numbers 1966-1972)
// ===========================================================================

// TEST1966: the Manifest type round-trips a `dims` map (name -> defver), and a
// manifest without one is refused: every manifest this library reads names
// the dims of its snapshot. The registry client refuses a served manifest
// without one, or with a dim pinned at no version.
async function test1966_manifestCarriesADimsMapAndRequiresIt() {
  const body = '{"version":11,"previous":10,"caps":{},"media":{},"aliases":{},"dims":{"language":1,"file-type":2}}';
  const m = Manifest.fromJSON(JSON.parse(body));
  assertEqual(m.dims['language'], 1, 'language defver');
  assertEqual(m.dims['file-type'], 2, 'file-type defver');
  assertEqual(JSON.parse(JSON.stringify(m.toJSON())).dims['file-type'], 2, 'round-trip file-type');

  const without = '{"version":11,"previous":10,"caps":{},"media":{},"aliases":{}}';
  assertThrowsMessage(() => Manifest.fromJSON(JSON.parse(without)), "'dims'", 'a manifest without dims is refused');

  const gone = await fakeRegistry(served => { delete served.manifest.dims; });
  const error = await refusedRegistry(gone.client.manifest(), FabricRegistryErrorCodes.PARSE, 'a served manifest without dims');
  assert(error.message.includes("no 'dims' map"), error.message);
  const torn = await fakeRegistry(served => { served.manifest.dims.language = 0; });
  await refusedRegistry(torn.client.manifest(), FabricRegistryErrorCodes.PARSE, 'a dim pinned at no version');
}

// TEST1967: getDim returns a dim the registry holds; a name the pinned
// manifest does not list is NotFound naming the manifest version, decided
// before any fetch (the registry is offline, and the error is not the
// offline one); a string that is no dim name is refused as such.
async function test1967_getDimResolvesThroughTheManifest() {
  const { client, asked, goOffline } = await fakeRegistry();
  const got = await client.getDim('language');
  assertEqual(got.value('es').title, 'ES', 'a value of the dim');
  assert(client.getCachedDim('language') === got, 'held');
  assertEqual(await client.dimDefverFor('language'), 1, 'its pinned defver');
  client.insertCachedDimForTest(StoredDim.fromJSON(dimJSON('register', 1, ['formal'])));

  goOffline();
  const before = asked.length;
  assert((await client.getDim('register')).value('formal') !== null, 'a held dim is answered without the registry');
  assert((await client.getDim('language')) === got, 'and so is a fetched one');
  const error = await refusedRegistry(client.getDim('tone'), FabricRegistryErrorCodes.NOT_FOUND, 'an unlisted dim');
  assert(error.message.includes("dim 'tone' is not part of manifest v8"), error.message);
  assertEqual(asked.length, before, 'nothing was fetched');
  await refusedRegistry(client.getDim('Tone'), FabricRegistryErrorCodes.VALIDATION, 'no dim name');
}

// TEST1968: a dim is addressed at dims/<sha256-of-name>/<defver>.json on the
// registry; a body served for it must be that dim at that version, with no
// field this library does not know, and must hold (values present, names
// unique). This mirror keeps no disk cache, so there is no cache path.
async function test1968_aDimObjectIsTheDimAndVersionAskedFor() {
  const { client, asked } = await fakeRegistry();
  assertEqual((await client.getDim('medium')).version, 2, 'the pinned version');
  assertEqual(asked.filter(url => url.includes('/dims/')).join(), `${REGISTRY}/defs/dims/${await sha256OfText('medium')}/v2.json`, 'its address');

  for (const [what, change, code, says] of [
    ['another name', served => { served.dims.medium.name = 'language'; }, FabricRegistryErrorCodes.PARSE, 'does not match requested name'],
    ['another version', served => { served.dims.medium.version = 1; }, FabricRegistryErrorCodes.PARSE, 'manifest pins defver 2'],
    ['an unknown field', served => { served.dims.medium.predicates = []; }, FabricRegistryErrorCodes.PARSE, 'predicates'],
    ['a value twice', served => { served.dims.medium.values.push(served.dims.medium.values[0]); }, FabricRegistryErrorCodes.VALIDATION, "declares value 'document' more than once"],
    ['no values', served => { served.dims.medium.values = []; }, FabricRegistryErrorCodes.VALIDATION, "dim 'medium' declares no values"],
  ]) {
    const other = await fakeRegistry(change);
    const error = await refusedRegistry(other.client.getDim('medium'), code, what);
    assert(error.message.includes(says), `${what}: ${error.message}`);
    assertEqual(other.client.getCachedDim('medium'), null, `${what}: not held`);
  }
}

// TEST1969: a cap's `dims` — the dims it was built from and the value chosen
// from each — survive a round-trip in order, under the wire key the registry
// publishes; a cap built from no dim carries no `dims` key; an entry with a
// key this capdag does not know is refused like an argument's, and so is one
// dim named twice. A cartridge re-serializes the caps it declares, so a
// dropped `dims` would leave its copy without them.
function test1969_capDimsRoundTripInOrderAndRefuseWhatTheyCannotHold() {
  const json = '{"urn":"cap:ask;constrained;in=\\"media:enc=utf8\\";language=en;out=\\"media:enc=utf8\\"","version":3,"title":"Ask","aliases":["ask-en"],"documentation":"Only about asking.","dims":[{"dim":"constrained","value":"constrained"},{"dim":"language","value":"en"}]}';
  const expected = '[{"dim":"constrained","value":"constrained"},{"dim":"language","value":"en"}]';
  const cap = Cap.fromJSON(JSON.parse(json));
  assert(cap.dims.every(d => d instanceof DimRef), 'dim references');
  assertEqual(JSON.stringify(cap.dims), expected, 'in order');
  const back = JSON.parse(JSON.stringify(cap.toJSON()));
  assertEqual(JSON.stringify(back.dims), expected, 'serialized under `dims`');
  const again = Cap.fromJSON(back);
  assertEqual(JSON.stringify(again.dims), expected, 'parsed again');
  assert(again.equals(cap), 'the same cap');

  const bare = new Cap(CapUrn.fromString('cap:effect=none'), 'Identity', ['identity']);
  assert(!('dims' in bare.toJSON()), 'no `dims` key when built from no dim');

  const extra = json.replace('{"dim":"language","value":"en"}', '{"dim":"language","value":"en","version":1}');
  assertThrowsMessage(() => Cap.fromJSON(JSON.parse(extra)), 'version', 'an unknown dims key is refused');
  const twice = json.replace('{"dim":"constrained","value":"constrained"}', '{"dim":"language","value":"es"}');
  assertThrowsMessage(() => Cap.fromJSON(JSON.parse(twice)), "dim 'language' is named more than once", 'one dim named twice is refused');
}

// TEST1970: a media def's `dims` survive from the registry body to the
// MediaDef, in order — read through the registry client and resolved from a
// media-definition list alike; a media def built from no dim has none; an
// entry with a key this capdag does not know is refused. (This mirror's
// MediaDef has no JSON form of its own, so there is no write-back leg.)
async function test1970_mediaDefDimsSurviveAndRefuseUnknownKeys() {
  const expected = '[{"dim":"medium","value":"document"},{"dim":"language","value":"en"}]';
  const { client } = await fakeRegistry(served => { served.media[PDF].dims = JSON.parse(expected); });
  const read = await client.getMediaDef(PDF);
  assert(read.dims.every(d => d instanceof DimRef), 'dim references');
  assertEqual(JSON.stringify(read.dims), expected, 'read from the registry, in order');

  const body = { urn: 'media:document;ext=pdf', version: 2, media_type: 'application/pdf', title: 'PDF Document', documentation: 'Only about PDFs.',
    dims: [{ dim: 'file-type', value: 'pdf' }, { dim: 'medium', value: 'document' }], extensions: ['pdf'] };
  const resolved = onlyDefinition(resolveMediaUrn(body.urn, [body]));
  assertEqual(JSON.stringify(resolved.dims), '[{"dim":"file-type","value":"pdf"},{"dim":"medium","value":"document"}]', 'resolved from a list');
  const bare = onlyDefinition(resolveMediaUrn('media:void', [{ urn: 'media:void', media_type: 'application/x-void', title: 'Void' }]));
  assertEqual(bare.dims.length, 0, 'built from no dim');

  const extra = JSON.parse(JSON.stringify(body));
  extra.dims[0].title = 'PDF';
  assertThrowsMessage(() => resolveMediaUrn(extra.urn, [extra]), 'title', 'an unknown dims key is refused');
  const served = await fakeRegistry(s => { s.media[PDF].dims = [{ dim: 'medium', value: 'document', title: 'Document' }]; });
  const error = await refusedRegistry(served.client.getMediaDef(PDF), FabricRegistryErrorCodes.PARSE, 'an unknown dims key from the registry');
  assert(error.message.includes('title'), error.message);
}

// TEST1971: what the client holds is held only as the pinned manifest names
// it. This mirror keeps no disk cache to hydrate from — a client reads one
// manifest and holds what it fetched in memory — so the rule is held where a
// definition enters the cache: a dim served at another version than the
// manifest pins is not held, and the definition naming it is not held
// either; forgetting the cache forgets the dims with the definitions; and
// there is no client at v0, so no dims there.
async function test1971_definitionsAreHeldOnlyWithTheirPinnedDims() {
  const naming = served => { served.cap.dims = [{ dim: 'language', value: 'en' }]; };
  const stale = await fakeRegistry(served => { naming(served); served.dims.language.version = 2; });
  // The dim's own refusal, as it is: another version is not the dim asked for.
  const error = await refusedRegistry(stale.client.getCap(EXTRACT_URN), FabricRegistryErrorCodes.PARSE, 'a cap whose dim is at another version');
  assert(error.message.includes("dim 'language'") && error.message.includes('manifest pins defver 1'), error.message);
  assertEqual(stale.client.getCachedDim('language'), null, 'the dim at another version is not held');
  notHeld(() => stale.client.capDefinition(EXTRACT_URN), FabricRegistryErrorCodes.PARSE, 'nor the cap naming it');

  const staleMedia = await fakeRegistry(served => { served.media[TEXT].dims = [{ dim: 'medium', value: 'text' }]; served.dims.medium.version = 1; });
  await refusedRegistry(staleMedia.client.getMediaDef(TEXT), FabricRegistryErrorCodes.PARSE, 'a media def whose dim is at another version');
  notHeld(() => staleMedia.client.mediaDefinition(TEXT), FabricRegistryErrorCodes.PARSE, 'nor the media def naming it');

  const { client } = await fakeRegistry(naming);
  await client.getCap(EXTRACT_URN);
  assert(client.capDefinition(EXTRACT_URN) !== null && client.getCachedDim('language') !== null, 'held together');
  client.invalidate();
  assertEqual(client.getCachedDim('language'), null, 'forgotten with the cap');
  assertThrowsMessage(() => new FabricRegistryClient(REGISTRY, 0), 'manifest version', 'no client at v0');
}

/** The message of the rejection of `promise`, which must reject. */
async function rejection(promise, what) {
  try {
    await promise;
  } catch (error) {
    return error.message;
  }
  throw new Error(`${what}: expected a rejection`);
}

// TEST1976: a cap a registry serves is the cap that was asked for, at the
// version the manifest pins: another cap's body, or this cap at another
// version, is refused before it is cached.
async function test1976_aServedCapIsTheOneAskedForAtItsPinnedVersion() {
  const good = await fakeRegistry();
  assertEqual((await good.client.getCap(EXTRACT_URN)).version, 3, 'the matching body');

  const otherUrn = CapUrn.fromString(`cap:in="${PDF}";extract-more;out="${TEXT}"`).toString();
  const other = await fakeRegistry(served => { served.cap.urn = otherUrn; });
  const otherMessage = await rejection(other.client.getCap(EXTRACT_URN), 'another cap');
  assert(otherMessage.includes(`cap object URN '${otherUrn}' does not match requested URN '${EXTRACT_URN}'`), otherMessage);

  const version = await fakeRegistry(served => { served.cap.version = 2; });
  const versionMessage = await rejection(version.client.getCap(EXTRACT_URN), 'another version');
  assert(versionMessage.includes(`cap '${EXTRACT_URN}' object reports version 2 but manifest pins defver 3`), versionMessage);
}

// TEST1977: a media definition a registry serves is the one that was asked
// for, at the version the manifest pins.
async function test1977_aServedMediaDefIsTheOneAskedForAtItsPinnedVersion() {
  const pdf = MediaUrn.fromString(PDF).toString();
  const good = await fakeRegistry();
  assertEqual((await good.client.getMediaDef(PDF)).version, 1, 'the matching body');

  const other = await fakeRegistry(served => { served.media[PDF] = mediaJSON('media:ext=png;image', 'PNG', 1); });
  const otherMessage = await rejection(other.client.getMediaDef(PDF), 'another definition');
  assert(otherMessage.includes(`does not match requested URN '${pdf}'`), otherMessage);

  const version = await fakeRegistry(served => { served.media[PDF].version = 2; });
  const versionMessage = await rejection(version.client.getMediaDef(PDF), 'another version');
  assert(versionMessage.includes(`media def '${pdf}' object reports version 2 but manifest pins defver 1`), versionMessage);
}

// TEST1978: every definition a manifest pins is at version 1 or later; a
// manifest pinning one at 0 is refused, and no client is pinned at manifest 0.
async function test1978_aManifestPinningADefinitionAtZeroIsRefused() {
  const zero = await fakeRegistry(served => { served.manifest.media[MediaUrn.fromString(PDF).toString()] = 0; });
  const message = await rejection(zero.client.getCap(EXTRACT_URN), 'a definition pinned at 0');
  assert(message.includes(`manifest v8 pins '${MediaUrn.fromString(PDF).toString()}' at 0, which is no definition version`), message);
  assertThrowsMessage(() => new FabricRegistryClient(REGISTRY, 0), 'manifest version', 'no client at manifest 0');
}

// TEST1972: a definition is cached only once every dim it names is held,
// with the value it names. A dim the manifest does not list is refused
// naming the definition, the dim and the manifest version, before any fetch
// of a dim; a value the dim does not declare is refused naming all three;
// one dim named twice is refused.
async function test1972_aDefinitionNeedsEveryDimItNames() {
  const held = await fakeRegistry(served => { served.cap.dims = [{ dim: 'language', value: 'en' }, { dim: 'medium', value: 'text' }, { dim: 'register', value: 'formal' }]; });
  held.client.insertCachedDimForTest(StoredDim.fromJSON(dimJSON('register', 1, ['formal'])));
  await held.client.getCap(EXTRACT_URN);
  assert(held.client.capDefinition(EXTRACT_URN) !== null, 'a cap whose dims and values are held is held');
  for (const name of ['language', 'medium']) assert(held.client.getCachedDim(name) !== null, `with ${name}`);
  assertEqual(held.asked.filter(url => url.includes('/dims/')).length, 2, 'a held dim is not fetched');

  const fr = await fakeRegistry(served => { served.cap.dims = [{ dim: 'language', value: 'fr' }]; });
  let error = await refusedRegistry(fr.client.getCap(EXTRACT_URN), FabricRegistryErrorCodes.VALIDATION, 'a value the dim lacks');
  assertEqual(error.message, `cap '${EXTRACT_URN}' names value 'fr' of dim 'language', which the dim does not declare`, 'names all three');
  notHeld(() => fr.client.capDefinition(EXTRACT_URN), FabricRegistryErrorCodes.VALIDATION, 'not held');

  const tone = await fakeRegistry(served => { served.cap.dims = [{ dim: 'tone', value: 'formal' }]; });
  error = await refusedRegistry(tone.client.getCap(EXTRACT_URN), FabricRegistryErrorCodes.NOT_FOUND, 'a dim the manifest lacks');
  assertEqual(error.message, `cap '${EXTRACT_URN}' names dim 'tone', which is not in manifest v8`, 'names the definition, the dim and the manifest');
  assert(!tone.asked.some(url => url.includes('/dims/')), 'no dim fetched');
  notHeld(() => tone.client.capDefinition(EXTRACT_URN), FabricRegistryErrorCodes.NOT_FOUND, 'not held');

  const media = await fakeRegistry(served => { served.media[PDF].dims = [{ dim: 'language', value: 'fr' }]; });
  error = await refusedRegistry(media.client.getMediaDef(PDF), FabricRegistryErrorCodes.VALIDATION, 'a media def with a value the dim lacks');
  assertEqual(error.message, `media def '${MediaUrn.fromString(PDF).toString()}' names value 'fr' of dim 'language', which the dim does not declare`, 'a media def alike');
  notHeld(() => media.client.mediaDefinition(PDF), FabricRegistryErrorCodes.VALIDATION, 'the media def is not held');

  const twice = await fakeRegistry(served => { served.cap.dims = [{ dim: 'language', value: 'en' }, { dim: 'language', value: 'en' }]; });
  error = await refusedRegistry(twice.client.getCap(EXTRACT_URN), FabricRegistryErrorCodes.PARSE, 'one dim named twice');
  assert(error.message.includes("dim 'language' is named more than once"), error.message);
}

// ============================================================================
// Test runner
// ============================================================================


// ============================================================================
// Unified planner plan-space (planner.js) — TEST1450+
// ============================================================================


/** Planner-specific throw assertion: any PlanStateError counts. */
function assertThrowsPlanState(fn, message) {
  try {
    fn();
  } catch (error) {
    if (error instanceof plannerNS.PlanStateError) return;
    throw new Error(`Expected PlanStateError but got ${error.name}: ${error.message} (${message})`);
  }
  throw new Error(`Expected PlanStateError but function succeeded: ${message}`);
}

// TEST1514: the provenance vocabulary grows with installers. A workspace
// build install parses to its named value; a spelling this build does not
// know parses, is preserved VERBATIM, round-trips, and is not BUNDLE (the
// one semantic value) — an unknown telemetry hint can never fail the
// cartridge.json parse and take the cartridge down with it.
function test1514_installSourceVocabularyTolerance() {
  const base = {
    name: 'candlecartridge',
    version: '1.227.800',
    channel: 'nightly',
    registry_url: 'https://cartridges-staging.machinefabric.com/v1/manifest',
    entry: 'candlecartridge',
    installed_at: '2026-08-14T22:26:59Z',
    fabric_manifest_version: 4,
  };
  // A drifted installer's spelling is tolerated but NOT blessed: the
  // protocol's vocabulary is registry/dev/bundle/app_installer, and a
  // writer's mistake never becomes a named value.
  const built = CartridgeJson.fromObject({ ...base, installed_from: 'build' });
  assert(built.installedFrom === 'build',
    `build is preserved verbatim like any unknown, got ${built.installedFrom}`);
  assert(!Object.values(CartridgeInstallSource).includes('build'),
    'build is not part of the protocol vocabulary');

  const unknown = CartridgeJson.fromObject({ ...base, installed_from: 'quantum_courier' });
  assert(unknown.installedFrom === 'quantum_courier',
    `unknown spellings are preserved verbatim, got ${unknown.installedFrom}`);
  assert(unknown.installedFrom !== CartridgeInstallSource.BUNDLE,
    'an unknown spelling is never the semantic bundle value');
  const rewritten = unknown.toObject ? unknown.toObject() : JSON.parse(JSON.stringify(unknown));
  assert((rewritten.installed_from || rewritten.installedFrom) === 'quantum_courier',
    'unknown spellings round-trip');
}

// TEST1450: a defaults-only request is AUTO with every knob at its default,
// and the proto JSON carries the documented wire shape.
function test1450_planRequestDefaults() {
  const request = new plannerNS.PlanRequest({
    sources: [{ mediaUrn: 'media:document;ext=pdf', isSequence: false }],
    exactTargets: ['media:enc=utf8;ext=txt;text=prose'],
  });
  assertEqual(request.isConfigured, false, 'defaults are not configured');
  const wire = request.toProtoJSON();
  assertEqual(wire.mode, 0, 'AUTO mode');
  assertEqual(wire.ranking, 0, 'intent ranking');
  assertEqual(wire.convergence.presence, 0, 'auto presence');
  assertEqual(wire.convergence.mechanism, 0, 'any mechanism');
  assertEqual(wire.sources[0].media_urn, 'media:document;ext=pdf', 'snake_case source field');
  assertEqual(wire.sources[0].is_sequence, false, 'snake_case sequence field');
  assertEqual(wire.max_depth, 0, '0 = engine default depth');
}

// TEST1451: at-depth REQUIRES a positive depth; a depth anywhere else is
// invalid; ranking never flips the request to CONFIGURED but any
// space-constraining knob does (mode is forced to CONFIGURED on the wire).
function test1451_planRequestKnobValidation() {
  assertThrowsPlanState(() => new plannerNS.PlanRequest({
    sources: [{ mediaUrn: 'media:document;ext=pdf', isSequence: false }],
    exactTargets: ['media:enc=utf8;ext=txt;text=prose'],
    convergenceLocation: 'at-depth',
  }), 'at-depth without a depth must throw');

  assertThrowsPlanState(() => new plannerNS.PlanRequest({
    sources: [{ mediaUrn: 'media:document;ext=pdf', isSequence: false }],
    exactTargets: ['media:enc=utf8;ext=txt;text=prose'],
    convergenceAtDepth: 2,
  }), 'a depth without at-depth must throw');

  const ranked = new plannerNS.PlanRequest({
    sources: [{ mediaUrn: 'media:document;ext=pdf', isSequence: false }],
    exactTargets: ['media:enc=utf8;ext=txt;text=prose'],
    ranking: 'shortest',
  });
  assertEqual(ranked.isConfigured, false, 'ranking alone never configures');
  assertEqual(ranked.toProtoJSON().mode, 0, 'ranking alone stays AUTO');

  const constrained = new plannerNS.PlanRequest({
    sources: [{ mediaUrn: 'media:document;ext=pdf', isSequence: false }],
    exactTargets: ['media:enc=utf8;ext=txt;text=prose'],
    convergenceMechanism: 'collect',
  });
  assertEqual(constrained.isConfigured, true, 'a mechanism constrains');
  assertEqual(constrained.toProtoJSON().mode, 1, 'constrained ⇒ CONFIGURED on the wire');

  assertThrowsPlanState(() => new plannerNS.PlanRequest({
    sources: [],
    exactTargets: ['media:enc=utf8;ext=txt;text=prose'],
  }), 'no sources must throw');
  assertThrowsPlanState(() => new plannerNS.PlanRequest({
    sources: [{ mediaUrn: 'media:document;ext=pdf', isSequence: false }],
    exactTargets: [],
  }), 'no targets must throw');
}

// TEST1452: every knob round-trips value → proto number → value, and an
// unknown value/number fails hard in both directions.
function test1452_knobProtoRoundTrip() {
  const knobs = [
    plannerNS.ConvergencePresence, plannerNS.ConvergenceLocation,
    plannerNS.ConvergenceMechanism, plannerNS.ConvergenceArity,
    plannerNS.DivergencePresence, plannerNS.DivergenceLocation,
    plannerNS.RankPolicy, plannerNS.PlanMode,
  ];
  for (const knob of knobs) {
    for (const value of knob.values) {
      assertEqual(knob.fromProto(knob.toProto(value)), value, `${knob.name} round-trips ${value}`);
    }
    assertThrowsPlanState(() => knob.toProto('no-such-value'), `${knob.name} rejects unknown value`);
    assertThrowsPlanState(() => knob.fromProto(999), `${knob.name} rejects unknown number`);
  }
}

// TEST1453: candidate/target parsers accept realistic proto-JSON and sort
// candidates by rank; malformed payloads (missing field, wrong type) fail
// hard with the offending path in the message.
function test1453_planResponseParsers() {
  const candidates = plannerNS.parsePlanCandidates({
    candidates: [
      {
        notation: '[n0 -> edge_1 -> n1]',
        label: 'Convert each',
        rank: 1,
        profile: { source_media: ['media:document;ext=pdf'], target_media: ['media:enc=utf8;ext=txt;text=prose'], apexes: [], converged: false, diverged: false },
        cost: { cap_steps: 2, total_steps: 2, max_leg_depth: 0 },
      },
      {
        notation: '[(n0, n1) -> edge_0 -> n2]',
        label: 'Combine via text',
        rank: 0,
        profile: {
          source_media: ['media:document;ext=pdf', 'media:ext=md;text=prose'],
          target_media: ['media:enc=utf8;ext=txt;text=prose'],
          apexes: [{ media_urn: 'media:enc=utf8;page', mechanism: 2, depth: 1 }],
          converged: true,
          diverged: false,
        },
        cost: { cap_steps: 3, total_steps: 4, max_leg_depth: 1 },
      },
    ],
  });
  assertEqual(candidates.length, 2, 'two candidates');
  assertEqual(candidates[0].rank, 0, 'sorted by rank');
  assertEqual(candidates[0].profile.apexes[0].mechanism, 'collect', 'proto mechanism decoded to knob value');
  assertEqual(candidates[0].profile.converged, true, 'converged carried');
  assertEqual(candidates[0].cost.capSteps, 3, 'cap_steps carried');
  assertEqual(candidates[0].cost.totalSteps, 4, 'total_steps carried');
  assertEqual(candidates[0].cost.maxLegDepth, 1, 'max_leg_depth carried');

  assertThrowsPlanState(
    () =>
      plannerNS.parsePlanCandidates({
        candidates: [
          {
            notation: '[n0 -> edge_1 -> n1]',
            label: 'Convert each',
            rank: 0,
            profile: { source_media: [], target_media: [], apexes: [], converged: false, diverged: false },
            cost: { cap_steps: 2, total_steps: 2 },
          },
        ],
      }),
    'a cost without max_leg_depth must fail hard'
  );

  assertThrowsPlanState(
    () => plannerNS.parsePlanCandidates({ candidates: [{ label: 'missing notation', rank: 0 }] }),
    'a candidate without notation must fail hard'
  );

  const targets = plannerNS.parseConvergentTargets({
    targets: [
      {
        media_def: 'media:enc=utf8;ext=txt;text=prose',
        display_name: 'Plain Text',
        min_total_steps: 3,
        apex: { media_urn: 'media:enc=utf8;page', mechanism: 2, depth: 1 },
        convergent: true,
        file_extension: 'txt',
      },
      {
        media_def: 'media:ext=png;image',
        display_name: 'PNG Image',
        min_total_steps: 2,
        convergent: false,
        file_extension: 'png',
      },
    ],
  });
  assertEqual(targets[0].apex.mediaUrn, 'media:enc=utf8;page', 'apex carried');
  assertEqual(targets[1].apex, null, 'independent target has no apex');
  assertThrowsPlanState(
    () => plannerNS.parseConvergentTargets({ targets: [{ display_name: 'no media_def' }] }),
    'a target without media_def must fail hard'
  );
}

async function runTests() {
  console.log('Running capdag-js tests...\n');

  // cap_urn.rs: TEST001-TEST050, TEST890-TEST891
  console.log('--- cap_urn.rs ---');
  runTest('TEST001: cap_urn_creation', test001_capUrnCreation);
  runTest('TEST002: direction_specs_required', test002_directionSpecsRequired);
  runTest('TEST003: direction_matching', test003_directionMatching);
  runTest('TEST004: unquoted_values_lowercased', test004_unquotedValuesLowercased);
  runTest('TEST005: quoted_values_preserve_case', test005_quotedValuesPreserveCase);
  runTest('TEST006: quoted_value_special_chars', test006_quotedValueSpecialChars);
  runTest('TEST007: quoted_value_escape_sequences', test007_quotedValueEscapeSequences);
  runTest('TEST008: mixed_quoted_unquoted', test008_mixedQuotedUnquoted);
  runTest('TEST009: unterminated_quote_error', test009_unterminatedQuoteError);
  runTest('TEST010: invalid_escape_sequence_error', test010_invalidEscapeSequenceError);
  runTest('TEST011: serialization_smart_quoting', test011_serializationSmartQuoting);
  runTest('TEST012: round_trip_simple', test012_roundTripSimple);
  runTest('TEST013: round_trip_quoted', test013_roundTripQuoted);
  runTest('TEST014: round_trip_escapes', test014_roundTripEscapes);
  runTest('TEST015: cap_prefix_required', test015_capPrefixRequired);
  runTest('TEST016: trailing_semicolon_equivalence', test016_trailingSemicolonEquivalence);
  runTest('TEST939: cap_urn_canonical_form_drops_wildcard_in_out', test939_capUrnCanonicalFormDropsWildcardInOut);
  runTest('TEST017: tag_matching', test017_tagMatching);
  runTest('TEST018: matching_case_sensitive_values', test018_matchingCaseSensitiveValues);
  runTest('TEST019: missing_tag_handling', test019_missingTagHandling);
  runTest('TEST020: specificity', test020_specificity);
  runTest('TEST021: builder', test021_builder);
  runTest('TEST022: builder_requires_direction', test022_builderRequiresDirection);
  runTest('TEST023: builder_preserves_case', test023_builderPreservesCase);
  runTest('TEST024: compatibility', test024_compatibility);
  runTest('TEST025: best_match', test025_bestMatch);
  runTest('TEST026: merge_and_subset', test026_mergeAndSubset);
  runTest('TEST027: wildcard_tag', test027_wildcardTag);
  runTest('TEST028: empty_cap_urn_not_allowed', test028_emptyCapUrnNotAllowed);
  runTest('TEST029: minimal_cap_urn', test029_minimalCapUrn);
  runTest('TEST030: extended_character_support', test030_extendedCharacterSupport);
  runTest('TEST031: wildcard_restrictions', test031_wildcardRestrictions);
  runTest('TEST7230: a_cap_tag_set_and_a_value_given_twice', test7230_aCapTagSetAndAValueGivenTwice);
  runTest('TEST7280: alias_with_upper_case_letter_refused', test7280_aliasWithUpperCaseLetterRefused);
  runTest('TEST032: duplicate_key_rejection', test032_duplicateKeyRejection);
  runTest('TEST033: numeric_key_restriction', test033_numericKeyRestriction);
  runTest('TEST034: empty_value_error', test034_emptyValueError);
  runTest('TEST035: has_tag_case_sensitive', test035_hasTagCaseSensitive);
  runTest('TEST036: with_tag_preserves_value', test036_withTagPreservesValue);
  runTest('TEST037: with_tag_rejects_empty_value', test037_withTagRejectsEmptyValue);
  runTest('TEST038: semantic_equivalence', test038_semanticEquivalence);
  runTest('TEST039: direction_specs_are_not_cap_tags', test039_directionSpecsAreNotCapTags);
  runTest('TEST040: matching_semantics_exact_match', test040_matchingSemanticsExactMatch);
  runTest('TEST041: matching_semantics_cap_missing_tag', test041_matchingSemanticsCapMissingTag);
  runTest('TEST042: matching_semantics_cap_has_extra_tag', test042_matchingSemanticsCapHasExtraTag);
  runTest('TEST043: matching_semantics_request_has_wildcard', test043_matchingSemanticsRequestHasWildcard);
  runTest('TEST044: matching_semantics_cap_has_wildcard', test044_matchingSemanticsCapHasWildcard);
  runTest('TEST045: matching_semantics_value_mismatch', test045_matchingSemanticsValueMismatch);
  runTest('TEST046: matching_semantics_fallback_pattern', test046_matchingSemanticsFallbackPattern);
  runTest('TEST047: matching_semantics_thumbnail_void_input', test047_matchingSemanticsThumbnailVoidInput);
  runTest('TEST048: matching_semantics_wildcard_direction', test048_matchingSemanticsWildcardDirection);
  runTest('TEST049: matching_semantics_cross_dimension', test049_matchingSemanticsCrossDimension);
  runTest('TEST050: matching_semantics_direction_mismatch', test050_matchingSemanticsDirectionMismatch);
  runTest('TEST890: direction_semantic_matching', test890_directionSemanticMatching);
  runTest('TEST891: direction_semantic_specificity', test891_directionSemanticSpecificity);

  // validation.rs: TEST053-TEST056
  console.log('\n--- validation.rs ---');
  console.log('  SKIP TEST053: N/A for JS (Rust-only validation infrastructure)');

  // media_urn.rs: TEST060-TEST078
  console.log('\n--- media_urn.rs ---');
  runTest('TEST060: wrong_prefix_fails', test060_wrongPrefixFails);
  console.log('  SKIP TEST061: REMOVED (binary/text distinction gone; see TEST067 for enc=)');
  runTest('TEST062: is_record', test062_isRecord);
  runTest('TEST063: is_scalar', test063_isScalar);
  runTest('TEST064: is_list', test064_isList);
  runTest('TEST065: is_opaque', test065_isOpaque);
  runTest('TEST066: is_json', test066_isJson);
  runTest('TEST067: is_text', test067_isText);
  runTest('TEST1973: plain_text_and_utf8_strings', test1973_plainTextAndUtf8Strings);
  runTest('TEST068: is_void', test068_isVoid);
  console.log('  SKIP TEST069-070: N/A for JS (Rust binary_media_urn_for_ext/text_media_urn_for_ext)');
  runTest('TEST071: to_string_roundtrip', test071_toStringRoundtrip);
  runTest('TEST072: constants_parse', test072_constantsParse);
  console.log('  SKIP TEST073: N/A for JS (Rust extension helpers)');
  runTest('TEST074: media_urn_matching', test074_mediaUrnMatching);
  runTest('TEST075: accepts', test075_accepts);
  runTest('TEST076: specificity', test076_specificity);
  runTest('TEST077: serde_roundtrip (JSON.stringify)', test077_serdeRoundtrip);
  runTest('TEST078: debug_matching_behavior', test078_debugMatchingBehavior);

  // media_def.rs: TEST088-TEST110
  console.log('\n--- media_def.rs ---');
  console.log('  SKIP TEST088-090: N/A for JS (async registry, Rust-only)');
  runTest('TEST6282: resolve_custom_media_def', test6282_resolveCustomMediaDef);
  runTest('TEST6283: resolve_custom_with_schema', test6283_resolveCustomWithSchema);
  runTest('TEST093: resolve_unresolvable_fails_hard', test93_resolveUnresolvableFailsHard);
  runTest('TEST7352: an_argument_of_a_set_of_values_is_held_to_a_shapes_definition', test7352_anArgumentOfASetOfValuesIsHeldToAShapesDefinition);
  runTest('TEST7353: an_output_of_a_set_of_values_is_held_to_a_shapes_definition', test7353_anOutputOfASetOfValuesIsHeldToAShapesDefinition);
  runTest('TEST8496: a_value_is_held_to_its_definitions_schema', test8496_aValueIsHeldToItsDefinitionsSchema);
  runTest('TEST8493: an_argument_is_held_to_every_draft07_keyword', test8493_anArgumentIsHeldToEveryDraft07Keyword);
  runTest('TEST7356: a_profile_url_is_no_rule_and_nothing_is_fetched', test7356_aProfileUrlIsNoRuleAndNothingIsFetched);
  runTest('TEST8498: an_argument_with_no_media_urn_is_refused', test8498_anArgumentWithNoMediaUrnIsRefused);
  console.log('  SKIP TEST094: N/A for JS (no registry concept)');
  console.log('  SKIP TEST095-098: N/A for JS (Rust serde/validation)');
  runTest('TEST099: resolved_is_binary', test99_resolvedIsBinary);
  runTest('TEST100: resolved_is_record', test100_resolvedIsRecord);
  runTest('TEST101: resolved_is_scalar', test101_resolvedIsScalar);
  runTest('TEST102: resolved_is_list', test102_resolvedIsList);
  runTest('TEST103: resolved_is_json', test103_resolvedIsJson);
  runTest('TEST104: resolved_is_text', test104_resolvedIsText);
  runTest('TEST105: metadata_propagation', test105_metadataPropagation);
  runTest('TEST106: metadata_with_validation', test106_metadataWithValidation);
  runTest('TEST107: extensions_propagation', test107_extensionsPropagation);
  runTest('TEST108: extensions_serialization', test108_extensionsSerialization);
  runTest('TEST109: extensions_with_metadata_and_validation', test109_extensionsWithMetadataAndValidation);
  runTest('TEST110: multiple_extensions', test110_multipleExtensions);
  runTest('TEST115: cap_arg_serialization', test115_capArgSerialization);
  runTest('TEST116: cap_arg_constructors', test116_capArgConstructors);
  runTest('TEST150: cap_manifest_json_serialization', test150_capManifestJsonSerialization);
  runTest('TEST597: cap_arg_with_full_definition', test597_capArgWithFullDefinition);

  // cap-fab-renderer.js uses CapFab in browse mode (static registry from
  // /api/capabilities). These tests guard the minimal API the renderer relies
  // on: new CapFab(), addCap(cap, registryName), getEdges(), getOutgoing().
  console.log('\n--- cap_fab (browse-mode API used by cap-fab-renderer) ---');
  runTest('cap_fab: add_cap_populates_edges_and_nodes', test6206_CapFabAddCapPopulatesEdgesAndNodes);
  runTest('cap_fab: get_outgoing_conforms_to_matching', test6208_CapFabGetOutgoingConformsToMatching);
  runTest('cap_fab: distinct_registry_names_recorded_per_edge', test6224_CapFabDistinctRegistryNames);

  // caller.rs: TEST156-TEST159
  console.log('\n--- caller.rs (StdinSource) ---');
  runTest('TEST156: stdin_source_from_data', test156_stdinSourceFromData);
  runTest('TEST157: stdin_source_from_file_reference', test157_stdinSourceFromFileReference);
  runTest('TEST158: stdin_source_empty_data', test158_stdinSourceWithEmptyData);
  runTest('TEST159: stdin_source_binary_content', test159_stdinSourceWithBinaryContent);

  // caller.rs: TEST274-TEST283
  console.log('\n--- caller.rs (CapArgumentValue) ---');
  runTest('TEST274: cap_argument_value_new', test274_capArgumentValueNew);
  runTest('TEST275: cap_argument_value_from_str', test275_capArgumentValueFromStr);
  runTest('TEST276: cap_argument_value_as_str_valid', test276_capArgumentValueAsStrValid);
  runTest('TEST277: cap_argument_value_as_str_invalid_utf8', test277_capArgumentValueAsStrInvalidUtf8);
  runTest('TEST278: cap_argument_value_empty', test278_capArgumentValueEmpty);
  console.log('  SKIP TEST279-281: N/A for JS (Rust Debug/Clone/Send traits)');
  runTest('TEST282: cap_argument_value_unicode', test282_capArgumentValueUnicode);
  runTest('TEST283: cap_argument_value_large_binary', test283_capArgumentValueLargeBinary);

  // standard/caps.rs: TEST304-TEST312
  console.log('\n--- standard/caps.rs ---');
  runTest('TEST304: media_availability_output_constant', test304_mediaAvailabilityOutputConstant);
  runTest('TEST305: media_path_output_constant', test305_mediaPathOutputConstant);
  runTest('TEST306: availability_and_path_output_distinct', test306_availabilityAndPathOutputDistinct);
  runTest('TEST307: model_availability_urn', test307_modelAvailabilityUrn);
  runTest('TEST308: model_path_urn', test308_modelPathUrn);
  runTest('TEST309: model_availability_and_path_are_distinct', test309_modelAvailabilityAndPathAreDistinct);
  runTest('TEST310: llm_generate_text_urn', test310_llmGenerateTextUrn);
  runTest('TEST312: all_urn_builders_produce_valid_urns', test312_allUrnBuildersProduceValidUrns);
  runTest('TEST7460: every_library_reads_the_standard_cap_urns_go_writes', test7460_everyLibraryReadsTheStandardCapUrnsGoWrites);

  // JS-specific tests (no Rust number)
  console.log('\n--- JS-specific ---');
  runTest('JS: resolve_media_urn_from_specs', test6242_JS_resolveMediaUrnFromSpecs);
  runTest('JS: cap_json_serialization', test6246_JS_capJSONSerialization);
  runTest('JS: cap_documentation_round_trip', test6249_JS_capDocumentationRoundTrip);
  runTest('JS: cap_documentation_omitted_when_null', test6253_JS_capDocumentationOmittedWhenNull);
  runTest('JS: media_def_documentation_propagates_through_resolve', test6257_JS_mediaDefDocumentationPropagatesThroughResolve);
  runTest('JS: stdin_source_kind_constants', test6261_JS_stdinSourceKindConstants);
  runTest('JS: stdin_source_null_data', test6265_JS_stdinSourceNullData);
  runTest('JS: media_def_construction', test6269_JS_mediaDefConstruction);

  // cartridge_repo: CartridgeRepoServer and CartridgeRepoClient tests
  console.log('\n--- cartridge_repo ---');
  runTest('TEST320: cartridge_info_construction', test320_cartridgeInfoConstruction);
  runTest('TEST321: cartridge_info_is_signed', test321_cartridgeInfoIsSigned);
  runTest('TEST323: cartridge_repo_server_validate_registry', test323_cartridgeRepoServerValidateRegistry);
  runTest('TEST324: cartridge_repo_server_transform_to_array', test324_cartridgeRepoServerTransformToArray);
  runTest('TEST325: cartridge_repo_server_get_cartridges', test325_cartridgeRepoServerGetCartridges);
  runTest('TEST326: cartridge_repo_server_get_cartridge_by_id', test326_cartridgeRepoServerGetCartridgeById);
  runTest('TEST327: cartridge_repo_server_search_cartridges', test327_cartridgeRepoServerSearchCartridges);
  runTest('TEST328: cartridge_repo_server_get_by_category', test328_cartridgeRepoServerGetByCategory);
  runTest('TEST329: cartridge_repo_server_get_by_cap', test329_cartridgeRepoServerGetByCap);
  runTest('TEST330: cartridge_repo_client_update_cache', test330_cartridgeRepoClientUpdateCache);
  runTest('TEST331: cartridge_repo_client_get_suggestions', test331_cartridgeRepoClientGetSuggestions);
  runTest('TEST332: cartridge_repo_client_get_cartridge', test332_cartridgeRepoClientGetCartridge);
  runTest('TEST333: cartridge_repo_client_get_all_caps', test333_cartridgeRepoClientGetAllCaps);
  runTest('TEST334: cartridge_repo_client_needs_sync', test334_cartridgeRepoClientNeedsSync);
  runTest('TEST335: cartridge_repo_server_client_integration', test335_cartridgeRepoServerClientIntegration);

  // cartridge_repo.rs: TEST1849-TEST1853 (host-compatibility resolution)
  console.log('\n--- cartridge_repo.rs (resolve_for_host) ---');
  runTest('TEST1849: resolve_for_host_compatible_latest', test1849_resolveForHostCompatibleLatest);
  runTest('TEST1850: resolve_for_host_compatible_outdated', test1850_resolveForHostCompatibleOutdated);
  runTest('TEST1851: resolve_for_host_incompatible', test1851_resolveForHostIncompatible);
  runTest('TEST1852: resolve_for_host_skips_build_with_no_installer', test1852_resolveForHostSkipsBuildWithNoInstaller);
  runTest('TEST1853: host_platform_normalized_form', test1853_hostPlatformNormalizedForm);
  runTest('TEST7400: a_build_without_packages_is_refused_whatever_package_it_carries', test7400_buildWithoutPackagesIsRefusedWhateverPackageItCarries);
  runTest('TEST7401: a_build_with_empty_packages_is_refused', test7401_buildWithEmptyPackagesIsRefused);
  runTest('TEST7402: a_build_with_packages_and_package_uses_packages', test7402_buildWithPackagesAndPackageUsesPackages);
  runTest('TEST7403: a_package_without_format_is_refused', test7403_packageWithoutFormatIsRefused);
  runTest('TEST7406: resolve_for_host_passes_over_a_build_for_another_fabric_manifest', test7406_resolveForHostPassesOverABuildForAnotherFabricManifest);
  runTest('TEST7407: resolve_for_host_installs_nothing_built_for_another_manifest', test7407_resolveForHostInstallsNothingBuiltForAnotherManifest);
  runTest('TEST7408: a_build_without_a_fabric_manifest_is_refused', test7408_aBuildWithoutAFabricManifestIsRefused);
  runTest('TEST7461: resolve_for_host_installs_what_the_systems_glibc_runs', test7461_resolveForHostInstallsWhatTheSystemsGlibcRuns);
  runTest('TEST7462: a_linux_build_declares_its_glibc_and_no_other_does', test7462_aLinuxBuildDeclaresItsGlibcAndNoOtherDoes);

  // manifest.rs: TEST1872-TEST1874 (registry_url_from_build_env)
  console.log('\n--- manifest.rs (registry_url_from_build_env) ---');
  runTest('TEST1872: registry_url_from_build_env_passes_through_nonempty', test1872_registryUrlFromBuildEnvPassesThroughNonempty);
  runTest('TEST1873: registry_url_from_build_env_none_for_dev', test1873_registryUrlFromBuildEnvNoneForDev);
  runTest('TEST1874: registry_url_from_build_env_rejects_empty_string', test1874_registryUrlFromBuildEnvRejectsEmptyString);

  // cartridge_discovery.rs: TEST1875-TEST1878 (scan-all discovery)
  console.log('\n--- cartridge_discovery.rs (discover_cartridges) ---');
  await runTest('TEST1875: scan_all_reaches_both_dev_and_registry_slugs', test1875_scanAllReachesBothDevAndRegistrySlugs);
  await runTest('TEST1876: other_channel_subtree_is_skipped', test1876_otherChannelSubtreeIsSkipped);
  await runTest('TEST1877: registry_cartridge_under_wrong_slug_is_bad_install', test1877_registryCartridgeUnderWrongSlugIsBadInstall);
  await runTest('TEST12923: a_registry_folder_is_proven_by_its_charter_not_its_name', test12923_aRegistryFolderIsProvenByItsCharterNotItsName);
  await runTest('TEST8078: a_failed_probe_quotes_the_cartridges_stderr', test8078_aFailedProbeQuotesTheCartridgesStderr);
  await runTest('TEST12912: a_charter_for_another_anchor_is_refused', test12912_aCharterForAnotherAnchorIsRefused);
  await runTest('TEST12913: a_charter_of_another_kind_is_refused', test12913_aCharterOfAnotherKindIsRefused);
  await runTest('TEST12919: a_location_takes_exactly_its_placeholders', test12919_aLocationTakesExactlyItsPlaceholders);
  await runTest('TEST12920: a_charter_out_of_shape_is_malformed', test12920_aCharterOutOfShapeIsMalformed);
  await runTest('TEST12921: a_stored_charter_holds_its_folder_to_its_slug', test12921_aStoredCharterHoldsItsFolderToItsSlug);
  await runTest('TEST12922: registry_folders_are_found_by_their_charters', test12922_registryFoldersAreFoundByTheirCharters);
  await runTest('TEST13005: a_cartridge_registry_is_read_through_its_charter', test13005_aCartridgeRegistryIsReadThroughItsCharter);
  await runTest('TEST13010: a_slug_is_one_registrys', test13010_aSlugIsOneRegistrys);
  await runTest('TEST23642: a_missing_manifest_is_an_error_naming_its_url', test23642_aMissingManifestIsAnErrorNamingItsUrl);
  await runTest('TEST23643: a_manifest_answered_with_an_http_error_is_an_error_naming_its_url', test23643_aManifestAnsweredWithAnHttpErrorIsAnErrorNamingItsUrl);
  await runTest('TEST23644: an_unreadable_manifest_is_an_error_naming_its_url', test23644_anUnreadableManifestIsAnErrorNamingItsUrl);
  await runTest('TEST23645: a_manifest_listing_no_cartridges_reads_as_empty', test23645_aManifestListingNoCartridgesReadsAsEmpty);
  await runTest('TEST1878: a_bundled_cartridge_is_refused_where_nothing_proves_it', test1878_aBundledCartridgeIsRefusedWhereNothingProvesIt);
  await runTest('TEST1907: the_newest_version_is_chosen_by_number_not_text', test1907_theNewestVersionIsChosenByNumberNotText);
  runTest('TEST1908: a_manifest_refusal_names_both_manifests_and_the_remedy', test1908_aManifestRefusalNamesBothManifestsAndTheRemedy);

  // media_urn.rs: TEST1312-TEST1315, TEST1298-TEST1302 (MediaUrn predicates)
  console.log('\n--- media_urn.rs (predicates) ---');
  runTest('TEST1312: is_image', test546_isImage);
  runTest('TEST1313: is_audio', test547_isAudio);
  runTest('TEST1314: is_video', test548_isVideo);
  runTest('TEST1315: is_numeric', test549_isNumeric);
  runTest('TEST1298: is_bool', test550_isBool);
  runTest('TEST1299: is_file_path', test551_isFilePath);
  runTest('TEST553: is_live_feed', test553_isLiveFeed);
  runTest('TEST1302: predicate_constant_consistency', test558_predicateConstantConsistency);
  runTest('TEST852: lub_identical', test852_lubIdentical);
  runTest('TEST853: lub_shared_key_keeps_the_values', test853_lubSharedKeyKeepsTheValues);
  runTest('TEST854: lub_partial_overlap', test854_lubPartialOverlap);
  runTest('TEST855: lub_list_vs_scalar', test855_lubListVsScalar);
  runTest('TEST856: lub_empty', test856_lubEmpty);
  runTest('TEST857: lub_single', test857_lubSingle);
  runTest('TEST858: lub_three_inputs', test858_lubThreeInputs);
  runTest('TEST859: lub_valued_tags', test859_lubValuedTags);
  runTest('TEST7231: a_media_type_splits_into_its_shapes_and_ends_on_their_bookends',
    test7231_aMediaTypeSplitsIntoItsShapesAndEndsOnTheirBookends);

  // cap_urn.rs: TEST1303-TEST1307 (CapUrn tier tests)
  console.log('\n--- cap_urn.rs (tier tests) ---');
  runTest('TEST1303: without_tag', test559_withoutTag);
  runTest('TEST1304: with_in_out_spec', test560_withInOutSpec);
  runTest('TEST563: find_all_matches', test563_findAllMatches);
  runTest('TEST477: matcher_first_registered_of_equal_rank_wins', test477_matcherFirstRegisteredOfEqualRankWins);
  runTest('TEST484: matcher_ranks_serving_caps_not_accepted_ones', test484_matcherRanksServingCapsNotAcceptedOnes);
  runTest('TEST1306: are_compatible', test564_areCompatible);
  runTest('TEST1307: with_tag_rejects_structural_keys', test566_withTagRejectsStructuralKeys);
  runTest('TEST1308: builder_rejects_structural_keys', test6544_builderRejectsStructuralKeys);
  runTest('TEST1294: rule15_void_input_with_stdin_rejected', test1294_rule15VoidInputWithStdinRejected);
  runTest('TEST1295: rule15_non_void_input_without_stdin_rejected', test1295_rule15NonVoidInputWithoutStdinRejected);
  runTest('TEST1296: rule15_void_input_cli_flag_only', test1296_rule15VoidInputCliFlagOnly);
  runTest('TEST1297: rule15_non_void_input_with_stdin', test1297_rule15NonVoidInputWithStdin);
  runTest('TEST1953: rule14_streaming_only_on_main_input', test1953_rule14StreamingOnlyOnMainInput);
  runTest('TEST1964: unknown_definition_field_is_refused', test1964_unknownDefinitionFieldIsRefused);
  runTest('TEST580: rule3_two_stdin_args_rejected', test580_rule3TwoStdinArgsRejected);
  runTest('TEST581: rule3_identical_stdin_urns_are_still_two_main_inputs', test581_rule3IdenticalStdinUrnsAreStillTwoMainInputs);
  runTest('TEST12705: rule15_the_stdin_argument_is_the_caps_input', test12705_rule15TheStdinArgumentIsTheCapsInput);
  runTest('TEST12706: rule17_argument_names', test12706_rule17ArgumentNames);
  runTest('TEST12707: rule18_accepts_and_the_two_urns_of_an_argument', test12707_rule18AcceptsAndTheTwoUrnsOfAnArgument);
  runTest('TEST12708: rule19_rule20_output_names_and_identities', test12708_rule19Rule20OutputNamesAndIdentities);
  runTest('TEST12709: rule21_exactly_one_main_output', test12709_rule21ExactlyOneMainOutput);
  runTest('TEST12710: rule22_what_an_output_carries', test12710_rule22WhatAnOutputCarries);
  runTest('TEST12711: validate_refuses_an_invalid_definition', test12711_validateRefusesAnInvalidDefinition);
  runTest('TEST7195: validate_recognises_identity_by_equivalence', test7195_validateRecognisesIdentityByEquivalence);
  runTest('TEST12712: advertised_cap_groups_reject_an_invalid_definition', test12712_advertisedCapGroupsRejectAnInvalidDefinition);
  runTest('TEST12713: built_in_definitions_pass_the_definition_rules', test12713_builtInDefinitionsPassTheDefinitionRules);
  runTest('TEST12717: an_advertised_manifest_is_parsed_and_checked', test12717_anAdvertisedManifestIsParsedAndChecked);

  // cap_urn.rs: TEST639-TEST653 (Cap URN wildcard tests)
  console.log('\n--- cap_urn.rs (wildcard tests) ---');
  runTest('TEST639: empty_cap_is_illegal', test6201_emptyCapIsIllegal);
  runTest('TEST640: in_only_is_illegal', test640_inOnlyIsIllegal);
  runTest('TEST641: out_only_is_illegal', test641_outOnlyIsIllegal);
  runTest('TEST642: in_out_without_values_are_illegal', test642_inOutWithoutValuesAreIllegal);
  runTest('TEST643: explicit_asterisk_is_illegal', test643_explicitAsteriskIsIllegal);
  runTest('TEST644: specific_in_wildcard_out_is_illegal', test644_specificInWildcardOutIsIllegal);
  runTest('TEST645: wildcard_in_specific_out', test645_wildcardInSpecificOut);
  runTest('TEST646: invalid_in_spec_fails', test646_invalidInSpecFails);
  runTest('TEST647: invalid_out_spec_fails', test647_invalidOutSpecFails);
  runTest('TEST648: wildcard_accepts_specific', test648_wildcardAcceptsSpecific);
  runTest('TEST825: dispatch_request_unconstrained_input', test825_dispatchRequestUnconstrainedInput);
  runTest('TEST12368: a_question_may_leave_a_side_unknown', test12368_aQuestionMayLeaveASideUnknown);
  runTest('TEST12369: a_querys_tags_are_asked_of_the_tags_a_cap_has', test12369_aQuerysTagsAreAskedOfTheTagsACapHas);
  runTest('TEST649: specificity_scoring', test649_specificityScoring);
  runTest('TEST650: wildcard_preserve_other_tags', test650_wildcardPreserveOtherTags);
  runTest('TEST651: wildcard_generic_forms_rejected', test6620_wildcardGenericFormsRejected);
  runTest('TEST652: cap_identity_constant_works', test6621_capIdentityConstantWorks);
  runTest('TEST653: invalid_effect_none_declaration_rejected', test653_invalidEffectNoneDeclarationRejected);
  runTest('TEST654: effect_none_preserves_runtime_media', test125_effectNonePreservesRuntimeMedia);
  runTest('TEST655: effect_declared_uses_declared_output', test126_effectDeclaredUsesDeclaredOutput);
  runTest('TEST656: invalid_effect_none_fails_hard', test127_invalidEffectNoneFailsHard);
  runTest('TEST657: effect_dispatch_requires_explicit_wildcard', test128_effectDispatchRequiresExplicitWildcard);
  runTest('TEST8150: registry_verdict_states_closed', test8150_registryVerdictStatesAreTheClosedWireVocabulary);
  runTest('TEST8151: chain_failure_classification', test8151_unreadableFormatIsUnverifiableAndRejectedKeyIsUntrusted);
  runTest('TEST8152: verified_and_unenforced_permit_attachment', test8152_verifiedAndUnenforcedPermitAttachment);
  runTest('TEST8153: trust_failures_never_transient', test8153_trustFailuresAreNeverTransient);
  runTest('TEST8154: contradictory_verdicts_refused', test8154_contradictoryVerdictsAreRefused);
  runTest('TEST8159: remedy_follows_from_state', test8159_theRemedyFollowsFromTheState);
  runTest('TEST8162: a_verdict_says_the_same_thing_at_a_different_time', test8162_aVerdictSaysTheSameThingAtADifferentTime);
  runTest('TEST8155: registry_verdict_wire_round_trip', test8155_registryVerdictWireRoundTrip);
  runTest('TEST8157: signature_formats_from_library', test8157_signatureFormatDiscriminatorsComeFromTheLibrary);
  runTest('TEST8158: attachment_kinds_separate_situations', test8158_attachmentKindsSeparateTheirSituations);
  runTest('TEST12166: the_implementation_is_the_proved_model', test12166_theImplementationIsTheProvedModel);
  runTest('TEST7123: admissibility_is_the_models', test7123_admissibilityIsTheModels);
  runTest('TEST7124: detection_is_the_models', test7124_detectionIsTheModels);
  runTest('TEST7330: structural_order_is_the_models', test7330_structuralOrderIsTheModels);
  runTest('TEST12597: every_model_function_carries_a_proved_claim', test12597_everyModelFunctionCarriesAProvedClaim);
  runTest('TEST8121: effect_conformance_declared_output_is_complete', test8121_effectConformanceDeclaredOutputIsComplete);
  runTest('TEST8122: effect_conformance_none_requires_equivalence', test8122_effectConformanceNoneRequiresEquivalence);
  runTest('TEST8123: effect_conformance_patch_requires_patched_input', test8123_effectConformancePatchRequiresPatchedInput);
  runTest('TEST7213: declared_output_is_read_complete_in_dispatch', test7213_declaredOutputIsReadCompleteInDispatch);
  runTest('TEST7214: dispatch_compares_what_the_cap_gives_for_what_is_sent', test7214_dispatchComparesWhatTheCapGivesForWhatIsSent);
  runTest('TEST7215: a_pattern_fits_what_a_cap_gives', test7215_aPatternFitsWhatACapGives);
  runTest('TEST7243: format_conversion_urns_are_the_published_caps', test7243_formatConversionUrnsAreThePublishedCaps);

  // machine module: parser tests (mirrors parser.rs)
  console.log('\n--- machine/parser.rs ---');

  // machine module: line-based mode tests
  console.log('\n--- machine/parser.rs (line-based) ---');

  // machine module: graph tests (mirrors graph.rs)
  console.log('\n--- machine/graph.rs ---');

  // machine module: serializer tests (mirrors serializer.rs)
  console.log('\n--- machine/serializer.rs ---');

  // machine module: builder tests
  console.log('\n--- machine/builder ---');

  // machine module: CapUrn.isEquivalent/isComparable
  console.log('\n--- machine/urn_predicates ---');
  runTest('MACHINE:cap_urn_is_equivalent', test6444_Machine_capUrnIsEquivalent);
  runTest('MACHINE:cap_urn_is_comparable', test6446_Machine_capUrnIsComparable);
  runTest('MACHINE:cap_urn_in_media_urn', test6448_Machine_capUrnInMediaUrn);
  runTest('MACHINE:cap_urn_out_media_urn', test6449_Machine_capUrnOutMediaUrn);
  runTest('MACHINE:media_urn_is_equivalent', test6450_Machine_mediaUrnIsEquivalent);
  runTest('MACHINE:media_urn_is_comparable', test6451_Machine_mediaUrnIsComparable);

  // Phase 0B: FabricRegistryClient
  console.log('\n--- registry/client ---');
  await runTest('TEST6467: registry_reads_a_cap_with_every_media_it_names', test6467_registryReadsACapWithEveryMediaItNames);
  await runTest('TEST6468: registry_reads_a_media_definition_strictly', test6468_registryReadsAMediaDefinitionStrictly);
  await runTest('TEST8048: registry_reads_the_universal_type_a_cap_names', test8048_registryReadsTheUniversalTypeACapNames);
  await runTest('TEST6469: registry_is_pinned_to_one_manifest', test6469_registryIsPinnedToOneManifest);
  await runTest('TEST6470: registry_aliases_and_machines_read_against_it', test6470_registryAliasesAndMachinesReadAgainstIt);
  await runTest('TEST7167: a_refused_manifest_fetch_is_reported_as_the_refusal', test7167_aRefusedManifestFetchIsReportedAsTheRefusal);
  await runTest('TEST7168: a_manifest_the_registry_does_not_have_is_not_found', test7168_aManifestTheRegistryDoesNotHaveIsNotFound);
  await runTest('TEST7169: a_refused_definition_fetch_is_reported_as_the_refusal', test7169_aRefusedDefinitionFetchIsReportedAsTheRefusal);
  await runTest('TEST7211: a_cap_naming_a_published_type_refined_by_absence_is_held', test7211_aCapNamingAPublishedTypeRefinedByAbsenceIsHeld);
  await runTest('TEST7350: a_cap_naming_a_set_of_values_is_held_with_each_shape', test7350_aCapNamingASetOfValuesIsHeldWithEachShape);
  await runTest('TEST7351: a_shape_the_manifest_lacks_is_refused_by_name', test7351_aShapeTheManifestLacksIsRefusedByName);
  await runTest('TEST8495: a_set_of_values_is_titled_by_each_shape', test8495_aSetOfValuesIsTitledByEachShape);
  await runTest('TEST7212: reference_base_drops_tags_admitting_absence', test7212_referenceBaseDropsTagsAdmittingAbsence);
  await runTest('TEST7170: a_registry_that_keeps_failing_is_reported_with_its_status', test7170_aRegistryThatKeepsFailingIsReportedWithItsStatus);
  await runTest('TEST7171: a_registry_that_does_not_answer_is_reported_as_a_timeout', test7171_aRegistryThatDoesNotAnswerIsReportedAsATimeout);
  await runTest('TEST7172: a_definition_the_registry_does_not_have_is_not_found', test7172_aDefinitionTheRegistryDoesNotHaveIsNotFound);
  await runTest('TEST7173: a_synchronous_lookup_reports_a_refused_fetch', test7173_aSynchronousLookupReportsARefusedFetch);
  await runTest('TEST7174: a_refused_alias_is_reported_as_the_refusal_not_as_undefined', test7174_aRefusedAliasIsReportedAsTheRefusalNotAsUndefined);
  await runTest('TEST7175: a_refused_fetch_is_remembered_by_lookups_that_cannot_wait', test7175_aRefusedFetchIsRememberedByLookupsThatCannotWait);
  await runTest('TEST7176: a_constant_whose_definition_was_refused_reports_the_refusal', test7176_aConstantWhoseDefinitionWasRefusedReportsTheRefusal);

  // The file media types an extension names, and what a file is
  console.log('\n--- registry/file_media ---');
  await runTest('TEST607: file_media_for_an_unknown_extension_is_none', test607_fileMediaForAnUnknownExtensionIsNone);
  await runTest('TEST608: file_media_for_extension_lists_the_declaring_definitions', test608_fileMediaForExtensionListsTheDeclaringDefinitions);
  await runTest('TEST609: content_types_that_list_an_extension_are_no_file_types', test609_contentTypesThatListAnExtensionAreNoFileTypes);
  await runTest('TEST7177: extensions_name_the_manifests_file_types_on_a_cold_cache', test7177_extensionsNameTheManifestsFileTypesOnAColdCache);
  await runTest('TEST7178: file_media_types_load_lazily_and_once', test7178_fileMediaTypesLoadLazilyAndOnce);
  await runTest('TEST7179: cached_file_media_types_are_not_fetched', test7179_cachedFileMediaTypesAreNotFetched);
  await runTest('TEST7180: offline_on_a_cold_cache_fails_naming_what_it_could_not_load', test7180_offlineOnAColdCacheFailsNamingWhatItCouldNotLoad);
  await runTest('TEST7181: common_extensions_are_their_file_types_without_adapters', test7181_commonExtensionsAreTheirFileTypesWithoutAdapters);
  await runTest('TEST7182: cartridge_claims_prove_refinements', test7182_cartridgeClaimsProveRefinements);
  await runTest('TEST7183: a_files_media_by_name_alone_is_every_kind_its_extension_names', test7183_aFilesMediaByNameAloneIsEveryKindItsExtensionNames);
  await runTest('TEST7184: validation_rules_prove_or_disprove_a_refinement', test7184_validationRulesProveOrDisproveARefinement);
  await runTest('TEST7331: file_types_of_an_extension_are_in_structural_order', test7331_fileTypesOfAnExtensionAreInStructuralOrder);
  runTest('TEST7332: a_proven_kind_outweighs_the_presumption_it_is_disjoint_from', test7332_aProvenKindOutweighsThePresumptionItIsDisjointFrom);
  runTest('TEST7333: a_claimed_candidate_makes_the_presumption_fall', test7333_aClaimedCandidateMakesThePresumptionFall);
  await runTest('TEST7334: two_unproven_disjoint_candidates_refuse_the_file', test7334_twoUnprovenDisjointCandidatesRefuseTheFile);
  runTest('TEST7335: a_claim_settles_two_disjoint_candidates', test7335_aClaimSettlesTwoDisjointCandidates);
  runTest('TEST7336: two_proven_disjoint_candidates_refuse_the_file', test7336_twoProvenDisjointCandidatesRefuseTheFile);
  runTest('TEST7337: a_cartridge_claiming_two_disjoint_kinds_refuses_the_file', test7337_aCartridgeClaimingTwoDisjointKindsRefusesTheFile);
  runTest('TEST7338: a_claim_proves_only_the_kind_it_names', test7338_aClaimProvesOnlyTheKindItNames);
  await runTest('TEST7339: extension_media_lists_every_kind_of_the_extension', test7339_extensionMediaListsEveryKindOfTheExtension);
  runTest('TEST7340: a_kind_saying_utf8_is_refuted_by_bytes_that_are_no_utf8', test7340_aKindSayingUtf8IsRefutedByBytesThatAreNoUtf8);
  await runTest('TEST7341: a_character_the_window_divides_is_the_windows', test7341_aCharacterTheWindowDividesIsTheWindows);
  runTest('TEST7342: a_byte_signature_tells_a_transport_stream_from_typescript', test7342_aByteSignatureTellsATransportStreamFromTypescript);
  runTest('TEST7343: only_a_valid_sequence_the_window_cuts_is_the_windows', test7343_onlyAValidSequenceTheWindowCutsIsTheWindows);
  runTest('TEST7344: a_byte_signature_is_read_strictly', test7344_aByteSignatureIsReadStrictly);
  console.log('  SKIP TEST7186-7187: N/A for JS (FabricRegistryClient holds what it fetches in memory only: it has no on-disk definition cache, so there is no cached manifest file to keep the file types beside)');

  // cap-fab-renderer pure helpers (no DOM dependency)
  console.log('\n--- cap-fab-renderer helpers ---');
  runTest('RENDERER: cardinalityLabel_allFourCases',          test6471_Renderer_cardinalityLabel_allFourCases);
  runTest('RENDERER: cardinalityLabel_usesUnicodeArrow',      test6472_Renderer_cardinalityLabel_usesUnicodeArrow);
  runTest('RENDERER: cardinalityFromCap_findsStdinArg',       test6473_Renderer_cardinalityFromCap_findsStdinArgNotFirstArg);
  runTest('RENDERER: cardinalityFromCap_scalarDefaults',      test6474_Renderer_cardinalityFromCap_scalarDefaultsWhenFieldsMissing);
  runTest('RENDERER: cardinalityFromCap_outputOnlySequence',  test6475_Renderer_cardinalityFromCap_outputOnlySequence);
  runTest('RENDERER: cardinalityFromCap_rejectsStringBool',   test6476_Renderer_cardinalityFromCap_rejectsStringIsSequence);
  runTest('RENDERER: cardinalityFromCap_throwsOnNonObject',   test6478_Renderer_cardinalityFromCap_throwsOnNonObject);
  runTest('RENDERER: canonicalMediaUrn_normalizesTagOrder',   test6479_Renderer_canonicalMediaUrn_normalizesTagOrder);
  runTest('RENDERER: canonicalMediaUrn_preservesValueTags',   test6480_Renderer_canonicalMediaUrn_preservesValueTags);
  runTest('RENDERER: canonicalMediaUrn_rejectsCapUrn',        test6481_Renderer_canonicalMediaUrn_rejectsCapUrn);
  runTest('RENDERER: mediaNodeLabel_rejectsUrnDerived',       test6482_Renderer_mediaNodeLabel_rejectsUrnDerivedLabels);
  runTest('RENDERER: buildBrowse_rejectsMissingMediaTitles',  test6483_Renderer_buildBrowseGraphData_rejectsMissingMediaTitles);
  runTest('TEST12872: browse_path_is_a_machine', test12872_Renderer_browsePathIsAMachine);

  console.log('\n--- cap-fab-renderer strand builder ---');
  runTest('RENDERER: validateStrandStep_unknownVariant',      test6484_Renderer_validateStrandStep_rejectsUnknownVariant);
  runTest('RENDERER: validateStrandStep_booleanIsSequence',   test6486_Renderer_validateStrandStep_requiresBooleanIsSequence);
  runTest('RENDERER: classifyStrandCapSteps_simple',          test6487_Renderer_classifyStrandCapSteps_capFlags);
  runTest('RENDERER: classifyStrandCapSteps_nested',          test6488_Renderer_classifyStrandCapSteps_nestedForks);
  runTest('RENDERER: buildStrand_singleCapPlain',             test6489_Renderer_buildStrandGraphData_singleCapPlain);
  runTest('RENDERER: buildStrand_sequenceShowsCardinality',   test6491_Renderer_buildStrandGraphData_sequenceShowsCardinality);
  runTest('RENDERER: buildStrand_foreachCollectSpan',         test6492_Renderer_buildStrandGraphData_foreachCollectSpan);
  runTest('RENDERER: buildStrand_standaloneCollect',          test6493_Renderer_buildStrandGraphData_standaloneCollect);
  runTest('RENDERER: buildStrand_unclosedForEachBody',        test6494_Renderer_buildStrandGraphData_unclosedForEachBody);
  runTest('RENDERER: buildStrand_nestedForEachThrows',        test6495_Renderer_buildStrandGraphData_nestedForEachThrows);
  runTest('RENDERER: collapseStrand_singleCapBody',           test6496_Renderer_collapseStrand_singleCapBodyKeepsCapOwnLabel);
  runTest('RENDERER: collapseStrand_unclosedForEachBody',     test6497_Renderer_collapseStrand_unclosedForEachBodyCollapses);
  runTest('RENDERER: collapseStrand_standaloneCollect',       test6498_Renderer_collapseStrand_standaloneCollectCollapses);
  runTest('RENDERER: collapseStrand_seqCapBeforeForeach',     test6499_Renderer_collapseStrand_sequenceProducingCapBeforeForeach);
  runTest('RENDERER: collapseStrand_plainCapMergesOutput',    test6500_Renderer_collapseStrand_plainCapMergesTrailingOutput);
  runTest('RENDERER: collapseStrand_plainCapDistinctTarget',  test6501_Renderer_collapseStrand_plainCapDistinctTargetNoMerge);
  runTest('RENDERER: validateStrand_missingSourceMediaUrn',   test6502_Renderer_validateStrandPayload_missingSourceMediaUrn);
  runTest('RENDERER: validateStrand_requiresCapInputs',       test7120_Renderer_validateStrandPayload_requiresAuthoritativeInputs);

  console.log('\n--- cap-fab-renderer run builder ---');
  runTest('RENDERER: validateBodyOutcome_negativeIndex',      test6503_Renderer_validateBodyOutcome_rejectsNegativeIndex);
  runTest('RENDERER: validateBodyOutcome_failureCoordinate',  test7121_Renderer_validateBodyOutcome_requiresExplicitFailureCoordinate);
  runTest('RENDERER: buildRun_pagesSuccessesAndFailures',     test6504_Renderer_buildRunGraphData_pagesSuccessesAndFailures);
  runTest('RENDERER: buildRun_unattributedFailureAtEntry',    test6505_Renderer_buildRunGraphData_unattributedFailureStopsAtEntry);
  runTest('RENDERER: buildRun_resolvesFailedStepToken',       test6506_Renderer_buildRunGraphData_resolvesExactFailedStepToken);
  runTest('RENDERER: buildRun_backboneHasNoForeachNode',      test6507_Renderer_buildRunGraphData_backboneHasNoForeachNode);
  runTest('RENDERER: buildRun_allFailedDropsPlaceholder',     test6508_Renderer_buildRunGraphData_allFailedDropsTargetPlaceholder);
  runTest('RENDERER: buildRun_unclosedForeachNoMerge',        test6509_Renderer_buildRunGraphData_unclosedForeachSuccessNoMerge);
  runTest('RENDERER: buildRun_closedForeachMerges',           test6510_Renderer_buildRunGraphData_closedForeachSuccessMergesAtCollectTarget);

  console.log('\n--- cap-fab-renderer editor-graph builder ---');
  runTest('RENDERER: validateEditorGraph_unknownKind',          test6511_Renderer_validateEditorGraphPayload_rejectsUnknownKind);
  runTest('RENDERER: buildEditorGraph_collapsesCapsIntoEdges',  test6512_Renderer_buildEditorGraphData_collapsesCapsIntoLabeledEdges);
  runTest('RENDERER: buildEditorGraph_loopEdgeGetsClass',       test6513_Renderer_buildEditorGraphData_loopMarkedEdgeGetsLoopClass);
  runTest('RENDERER: buildEditorGraph_cardinalityFromIsSeq',    test6514_Renderer_buildEditorGraphData_cardinalityFromDataSlotSequenceFlags);
  runTest('RENDERER: buildEditorGraph_incompleteCapDropped',    test6515_Renderer_buildEditorGraphData_capWithoutCompleteArgsIsDropped);
  runTest('RENDERER: buildEditorGraph_rejectsEdgeMissingSrc',   test6516_Renderer_buildEditorGraphData_rejectsEdgeWithMissingSource);

  console.log('\n--- cap-fab-renderer resolved-machine builder ---');
  runTest('RENDERER: buildResolvedMachine_singleStrandLinear',     test6517_Renderer_buildResolvedMachineGraphData_singleStrandLinearChain);
  runTest('RENDERER: buildResolvedMachine_loopGetsLoopClass',      test6518_Renderer_buildResolvedMachineGraphData_loopEdgeGetsLoopClass);
  runTest('RENDERER: buildResolvedMachine_fanInOneEdgePerSrc',     test6519_Renderer_buildResolvedMachineGraphData_fanInProducesEdgePerAssignment);
  runTest('RENDERER: buildResolvedMachine_multiStrandDisjoint',    test6520_Renderer_buildResolvedMachineGraphData_multiStrandKeepsStrandsDisjoint);
  runTest('RENDERER: buildResolvedMachine_dupNodeIdFails',         test6521_Renderer_buildResolvedMachineGraphData_duplicateNodeIdAcrossStrandsFailsHard);
  runTest('RENDERER: validateResolvedMachine_rejectsMissingFields', test6522_Renderer_validateResolvedMachinePayload_rejectsMissingFields);
  runTest('TEST12839: renderer_draws_the_librarys_machine_payload', test12839_rendererDrawsTheLibrarysMachinePayload);

  console.log('\n--- CapKind classifier (test1800–test1805) ---');
  runTest('TEST1800: kind_identity_requires_effect_none',   test1800_kindIdentityOnlyForBareCap);
  runTest('TEST1801: kind_source_when_input_is_void',       test1801_kindSourceWhenInputIsVoid);
  runTest('TEST1802: kind_sink_when_output_is_void',        test1802_kindSinkWhenOutputIsVoid);
  runTest('TEST1803: kind_effect_when_both_sides_void',     test1803_kindEffectWhenBothSidesVoid);
  runTest('TEST1804: kind_transform_for_normal_processors', test1804_kindTransformForNormalDataProcessors);
  runTest('TEST1805: kind_invariant_under_canonical',       test1805_kindInvariantUnderCanonicalSpellings);

  console.log('\n--- media:void atomicity (test1810) ---');
  runTest('TEST1810: media_void_is_atomic',                 test1810_mediaVoidIsAtomic);
  runTest('TEST1811: void_atomicity_reads_the_marker',     test1811_voidAtomicityReadsTheMarker);
  runTest('TEST1812: marker_predicates_read_the_marker',   test1812_markerPredicatesReadTheMarker);

  console.log('\n--- Truth-table specificity (test1820–test1824) ---');
  runTest('TEST1820: specificity_question_is_zero',         test1820_specificityQuestionIsZero);
  runTest('TEST1821: specificity_must_not_have_is_five',    test1821_specificityMustNotHaveIsFive);
  runTest('TEST1822: specificity_must_have_any_is_two',     test1822_specificityMustHaveAnyIsTwo);
  runTest('TEST1823: specificity_exact_value_is_four',      test1823_specificityExactValueIsFour);
  runTest('TEST1824: specificity_combined_y_axis',          test1824_specificityCombinedYAxis);

  console.log('\n--- Six-form canonicalization (test1830–test1835) ---');
  runTest('TEST1830: canonicalize_no_constraint',           test1830_canonicalizeNoConstraint);
  runTest('TEST1831: canonicalize_absent_or_not_value',     test1831_canonicalizeAbsentOrNotValue);
  runTest('TEST1832: canonicalize_must_have_any',           test1832_canonicalizeMustHaveAny);
  runTest('TEST1833: canonicalize_present_not_value',       test1833_canonicalizePresentNotValue);
  runTest('TEST1834: canonicalize_exact_value',             test1834_canonicalizeExactValue);
  runTest('TEST1835: canonicalize_must_not_have',           test1835_canonicalizeMustNotHave);
  runTest('TEST6759: constructors_normalize_directions_like_parsing', test6759_constructorsNormalizeDirectionsLikeParsing);
  runTest('TEST7242: media_def_kind_predicates_read_the_marker', test7242_mediaDefKindPredicatesReadTheMarker);
  runTest('TEST6760: quoted_structural_sigils_are_literal', test6760_quotedStructuralSigilsAreLiteral);
  runTest('TEST6761: cu1_cu2_messages', test6761_cu1Cu2Messages);
  runTest('TEST6762: documented_canonical_forms', test6762_documentedCanonicalForms);
  runTest('TEST6763: documented_ranking_examples', test6763_documentedRankingExamples);
  runTest('TEST7410: specializes_on_the_input_both_take_with_any_effect', test7410_specializesOnTheInputBothTakeWithAnyEffect);
  await runTest('TEST7411: a_file_by_its_extension_alone_is_the_join_of_its_kinds', test7411_aFileByItsExtensionAloneIsTheJoinOfItsKinds);
  await runTest('TEST7412: an_extension_whose_join_is_no_file_type_names_no_source', test7412_anExtensionWhoseJoinIsNoFileTypeNamesNoSource);

  console.log('\n--- Truth-table cross-product + axis weighting (test1842–test1846) ---');
  runTest('TEST1842: truth_table_full_cross_product',       test1842_truthTableFullCrossProduct);
  runTest('TEST1843: reject_invalid_combinations',          test6734_rejectInvalidCombinations);
  runTest('TEST1844: axis_weighting_out_dominates',         test6735_axisWeightingOutDominates);
  runTest('TEST1845: axis_weighting_in_dominates_y',        test1845_axisWeightingInDominatesY);
  runTest('TEST1846: axis_weighting_decoded_layout',        test6736_axisWeightingDecodedLayout);

  // Cap.version round-trip tests
  runTest('TEST8509: cap_version_zero_omitted_on_wire',     test8509_capVersionZeroOmittedOnWire);
  runTest('TEST1848: cap_version_nonzero_on_wire',          test1848_capVersionNonZeroOnWire);

  console.log('\n--- CapArg stream URN + main input (test7100–test7104) ---');
  runTest('TEST7100: stream_urn_prefers_stdin_source_urn',   test7100_streamUrnReturnsStdinSourceUrnWhenItDiffersFromSlotUrn);
  runTest('TEST7101: stream_urn_falls_back_to_media_urn',    test7101_streamUrnFallsBackToDeclaredMediaUrnWithoutStdinSource);
  runTest('TEST7102: is_main_input_by_urn_equivalence',      test7102_isMainInputTrueOnTagOrderInsensitiveEquivalenceToInSpec);
  runTest('TEST7103: is_main_input_false_without_stdin',     test7103_isMainInputFalseWithoutEquivalentStdinSource);
  runTest('TEST7104: multi_arg_main_input_partition',        test7104_multiArgCapExactlyOneMainInputAndPartitionOfRest);

  runTest('TEST1880: alias_name_normalization_rules',       test1880_aliasNameNormalizationRules);
  runTest('TEST1980: alias_names_lowercase_only_ascii_letters', test1980_aliasNamesLowercaseOnlyAsciiLetters);
  runTest('TEST1983: the_default_model_is_the_model_spec_arguments_default', test1983_theDefaultModelIsTheModelSpecArgumentsDefault);
  runTest('TEST1881: token_urn_vs_alias_detection',         test1881_tokenUrnVsAliasDetection);
  runTest('TEST1882: classify_alias_target_by_prefix',      test1882_classifyAliasTargetByPrefix);
  runTest('TEST1887: manifest_serde_round_trips_aliases',   test1887_manifestSerdeRoundTripsAliases);

  console.log('\n--- URN→alias display + aliased serialization (test1894–test1896, test1196) ---');
  runTest('TEST1894: select_display_alias_ordering',         test1894_selectDisplayAliasOrdering);
  runTest('TEST1895: display_alias_for_urn',                 test1895_displayAliasForUrn);
  runTest('TEST1896: cached_cap_aliases_filters_to_cap',     test1896_cachedCapAliasesFiltersToCapTargets);

  console.log('\n--- fabric dims (test1966–test1972) ---');
  await runTest('TEST1966: manifest_carries_a_dims_map_and_requires_it', test1966_manifestCarriesADimsMapAndRequiresIt);
  await runTest('TEST1967: get_dim_resolves_through_the_manifest', test1967_getDimResolvesThroughTheManifest);
  await runTest('TEST1968: a_dim_object_is_the_dim_and_version_asked_for', test1968_aDimObjectIsTheDimAndVersionAskedFor);
  runTest('TEST1969: cap_dims_round_trip_in_order_and_refuse_what_they_cannot_hold', test1969_capDimsRoundTripInOrderAndRefuseWhatTheyCannotHold);
  await runTest('TEST1970: media_def_dims_survive_and_refuse_unknown_keys', test1970_mediaDefDimsSurviveAndRefuseUnknownKeys);
  await runTest('TEST1971: definitions_are_held_only_with_their_pinned_dims', test1971_definitionsAreHeldOnlyWithTheirPinnedDims);
  await runTest('TEST1976: a_served_cap_is_the_one_asked_for_at_its_pinned_version', test1976_aServedCapIsTheOneAskedForAtItsPinnedVersion);
  await runTest('TEST1977: a_served_media_def_is_the_one_asked_for_at_its_pinned_version', test1977_aServedMediaDefIsTheOneAskedForAtItsPinnedVersion);
  await runTest('TEST1978: a_manifest_pinning_a_definition_at_zero_is_refused', test1978_aManifestPinningADefinitionAtZeroIsRefused);
  await runTest('TEST1972: a_definition_needs_every_dim_it_names', test1972_aDefinitionNeedsEveryDimItNames);

  // planner.js: unified plan-space vocabulary
  console.log('--- planner.js ---');
  runTest('TEST1514: install_source_vocabulary_tolerance', test1514_installSourceVocabularyTolerance);
  runTest('TEST1450: plan_request_defaults', test1450_planRequestDefaults);
  runTest('TEST1451: plan_request_knob_validation', test1451_planRequestKnobValidation);
  runTest('TEST1452: knob_proto_round_trip', test1452_knobProtoRoundTrip);
  runTest('TEST1453: plan_response_parsers', test1453_planResponseParsers);

  // Summary
  console.log(`\n${passCount + failCount} tests: ${passCount} passed, ${failCount} failed`);
  if (failCount > 0) {
    console.log('ERR Some tests failed!');
    process.exit(1);
  } else {
    console.log('OK All tests passed!');
  }
}


// ============================================================================
// Registry verdicts — the vocabulary a consumer concludes about a REGISTRY
// ============================================================================

/** TEST8150: the wire vocabulary is closed and matches the Rust mirror. */
function test8150_registryVerdictStatesAreTheClosedWireVocabulary() {
  const expected = [
    'verified', 'pending', 'offline', 'unreachable',
    'http_error', 'malformed', 'unchartered', 'unsigned', 'untrusted', 'unverifiable', 'unenforced',
  ];
  assertEqual(REGISTRY_VERDICT_STATES.length, expected.length, 'state count matches the Rust mirror');
  for (const state of expected) {
    assert(REGISTRY_VERDICT_STATES.includes(state), `wire vocabulary carries '${state}'`);
  }
  const reasons = [
    'malformed_envelope', 'unsupported_envelope_format', 'malformed_certificate',
    'unsupported_certificate_format', 'empty_certificate_list', 'insufficient_root_signatures',
    'expired_certificate', 'not_yet_valid_certificate', 'environment_mismatch',
    'key_id_mismatch', 'no_authorizing_certificate', 'manifest_signature_invalid',
    'charter_malformed', 'charter_unsupported_format', 'charter_signature_invalid',
    'charter_anchor_mismatch', 'charter_kind_mismatch', 'charter_environment_mismatch',
    'charter_fabric_mismatch', 'charter_not_yet_valid', 'charter_expired', 'charter_folder_mismatch',
    'charter_slug_taken',
  ];
  assertEqual(CHAIN_FAILURE_REASONS.length, reasons.length, 'reason count matches the Rust mirror');
  for (const reason of reasons) {
    assert(CHAIN_FAILURE_REASONS.includes(reason), `wire vocabulary carries '${reason}'`);
  }
  assertRefuses(() => registryVerdictPermitsAttachment('network_error'), /unknown registry verdict state/);
}

/** TEST8151: a format this build cannot read is OUR limitation — never the
 *  registry being untrustworthy, and never a network problem. */
function test8151_unreadableFormatIsUnverifiableAndRejectedKeyIsUntrusted() {
  for (const unevaluable of [
    ChainFailureReason.MALFORMED_ENVELOPE,
    ChainFailureReason.UNSUPPORTED_ENVELOPE_FORMAT,
    ChainFailureReason.MALFORMED_CERTIFICATE,
    ChainFailureReason.UNSUPPORTED_CERTIFICATE_FORMAT,
    ChainFailureReason.EMPTY_CERTIFICATE_LIST,
    ChainFailureReason.CHARTER_MALFORMED,
    ChainFailureReason.CHARTER_UNSUPPORTED_FORMAT,
  ]) {
    assertEqual(
      registryVerdictStateForChainFailure(unevaluable),
      RegistryVerdictState.UNVERIFIABLE,
      `${unevaluable} could not be judged at all`,
    );
  }
  for (const judged of [
    ChainFailureReason.INSUFFICIENT_ROOT_SIGNATURES,
    ChainFailureReason.EXPIRED_CERTIFICATE,
    ChainFailureReason.NOT_YET_VALID_CERTIFICATE,
    ChainFailureReason.ENVIRONMENT_MISMATCH,
    ChainFailureReason.KEY_ID_MISMATCH,
    ChainFailureReason.NO_AUTHORIZING_CERTIFICATE,
    ChainFailureReason.MANIFEST_SIGNATURE_INVALID,
    ChainFailureReason.CHARTER_SIGNATURE_INVALID,
    ChainFailureReason.CHARTER_ANCHOR_MISMATCH,
    ChainFailureReason.CHARTER_KIND_MISMATCH,
    ChainFailureReason.CHARTER_ENVIRONMENT_MISMATCH,
    ChainFailureReason.CHARTER_FABRIC_MISMATCH,
    ChainFailureReason.CHARTER_NOT_YET_VALID,
    ChainFailureReason.CHARTER_EXPIRED,
    ChainFailureReason.CHARTER_FOLDER_MISMATCH,
    ChainFailureReason.CHARTER_SLUG_TAKEN,
  ]) {
    assertEqual(
      registryVerdictStateForChainFailure(judged),
      RegistryVerdictState.UNTRUSTED,
      `${judged} is a judgement that WAS reached`,
    );
  }
  assertRefuses(() => registryVerdictStateForChainFailure('bad_signature'), /unknown chain failure reason/);
}

/** TEST8152: a verified registry and a build that enforces no release roots
 *  let a cartridge attach; every other state, `pending` included, holds it
 *  back. */
function test8152_verifiedAndUnenforcedPermitAttachment() {
  for (const state of REGISTRY_VERDICT_STATES) {
    assertEqual(
      registryVerdictPermitsAttachment(state),
      state === RegistryVerdictState.VERIFIED || state === RegistryVerdictState.UNENFORCED,
      `permits_attachment('${state}')`,
    );
  }
  // A DEV BUILD HAS TO WORK, and it says which of the two it is: "we checked
  // and it passed" and "we did not check" are different facts.
  assert(registryVerdictPermitsAttachment(RegistryVerdictState.UNENFORCED));
  assert(!registryVerdictIsTrustFailure(RegistryVerdictState.UNENFORCED));
  assert(!registryVerdictIsTransient(RegistryVerdictState.UNENFORCED));
  assertEqual(registryVerdictRemedy(RegistryVerdictState.UNENFORCED), RegistryRemedy.NONE);
}

/** TEST8153: a refusal never resolves itself, so nothing may present it as
 *  worth retrying. */
function test8153_trustFailuresAreNeverTransient() {
  for (const state of REGISTRY_VERDICT_STATES) {
    assert(
      !(registryVerdictIsTrustFailure(state) && registryVerdictIsTransient(state)),
      `'${state}' cannot be both a refusal and something a retry could fix`,
    );
  }
  assert(registryVerdictIsTrustFailure(RegistryVerdictState.UNVERIFIABLE));
  assert(registryVerdictIsTrustFailure(RegistryVerdictState.UNTRUSTED));
  assert(registryVerdictIsTrustFailure(RegistryVerdictState.UNSIGNED));
  assert(registryVerdictIsTransient(RegistryVerdictState.UNREACHABLE));
  assert(registryVerdictIsTransient(RegistryVerdictState.PENDING));
  // Policy is not transient: it holds until an operator changes it.
  assert(!registryVerdictIsTransient(RegistryVerdictState.OFFLINE));
  assert(!registryVerdictIsTrustFailure(RegistryVerdictState.OFFLINE));
}

/** TEST8162: WHEN IS A VERDICT NEWS? Both desktop clients re-verify their
 *  registries after every discovery round and re-run discovery when the
 *  verdicts "changed". Change had to mean "the registry said something
 *  different", and comparing whole verdicts cannot mean that: they carry the
 *  moment of the check, so the same answer taken a second later is a different
 *  value. That is the loop that left an engine discovering cartridges forever. */
function test8162_aVerdictSaysTheSameThingAtADifferentTime() {
  const earlier = RegistryVerdict.verified('https://r.example', 1756000000);
  const later = RegistryVerdict.verified('https://r.example', 1756000931);
  assert(
    JSON.stringify(earlier.toJSON()) !== JSON.stringify(later.toJSON()),
    'they are not the same value — one is a later check',
  );
  assert(earlier.statesTheSameAs(later), 'but they say the same thing about the registry');

  for (const differing of [
    RegistryVerdict.stated('https://r.example', RegistryVerdictState.UNREACHABLE, 'connection timed out', 1756000000),
    RegistryVerdict.httpError('https://r.example', 503, 'the registry answered HTTP 503', 1756000000),
    RegistryVerdict.chainFailed('https://r.example', ChainFailureReason.MANIFEST_SIGNATURE_INVALID, 'signature does not verify', 1756000000),
    RegistryVerdict.verified('https://other.example/manifest', 1756000000),
  ]) {
    assert(!earlier.statesTheSameAs(differing), `${differing.state} is a different statement about the registry`);
  }

  // 404 and 503 are different situations with different remedies.
  assert(
    !RegistryVerdict.httpError('https://r.example', 404, 'the registry answered HTTP 404', 1756000000)
      .statesTheSameAs(RegistryVerdict.httpError('https://r.example', 503, 'the registry answered HTTP 503', 1756000000)),
    '404 and 503 are different situations with different remedies',
  );

  assertRefuses(() => earlier.statesTheSameAs({ state: 'verified' }),
    /compares two registry verdicts/, 'a bare object is not a verdict');
}

/** TEST8159: the remedy follows from the state, and "check the network" is
 *  reachable from exactly one state. That sentence used to be appended to every
 *  held-cartridge message whatever the cause, which is how a signature format a
 *  build could not read sent operators to their router. */
function test8159_theRemedyFollowsFromTheState() {
  const network = REGISTRY_VERDICT_STATES.filter(
    (state) => registryVerdictRemedy(state) === RegistryRemedy.CHECK_NETWORK,
  );
  assertEqual(network.length, 1, 'exactly one state is a network problem');
  assertEqual(network[0], RegistryVerdictState.UNREACHABLE);
  for (const state of REGISTRY_VERDICT_STATES) {
    if (!registryVerdictIsTrustFailure(state)) continue;
    const remedy = registryVerdictRemedy(state);
    assert(
      remedy === RegistryRemedy.DO_NOT_PROCEED || remedy === RegistryRemedy.UPDATE_CLIENT,
      `'${state}' is a refusal; its remedy must not be a retry (got '${remedy}')`,
    );
  }
  // The one that was misclassified: our limitation, so update the client —
  // never distrust the registry, never touch the network.
  assertEqual(registryVerdictRemedy(RegistryVerdictState.UNVERIFIABLE), RegistryRemedy.UPDATE_CLIENT);
  assertEqual(registryVerdictRemedy(RegistryVerdictState.UNTRUSTED), RegistryRemedy.DO_NOT_PROCEED);
  assertEqual(registryVerdictRemedy(RegistryVerdictState.VERIFIED), RegistryRemedy.NONE);
  assertEqual(registryVerdictRemedy(RegistryVerdictState.PENDING), RegistryRemedy.WAIT);
  // Policy is the operator's setting, not their router.
  assertEqual(registryVerdictRemedy(RegistryVerdictState.OFFLINE), RegistryRemedy.CHANGE_NETWORK_POLICY);
  assertRefuses(() => registryVerdictRemedy('flaky'), /unknown registry verdict state/);
}

/** TEST8154: illegal states are unrepresentable — every contradiction is
 *  refused at construction. */
function test8154_contradictoryVerdictsAreRefused() {
  const URL = 'https://cartridges.example/v1/manifest';
  const now = 1700000000;
  assertRefuses(
    () => RegistryVerdict.stated(URL, RegistryVerdictState.UNREACHABLE, '', now),
    /must carry the detail/,
  );
  assertRefuses(
    () => RegistryVerdict.stated(URL, RegistryVerdictState.VERIFIED, 'all good', now),
    /states no failure/,
  );
  assertRefuses(
    () => RegistryVerdict.stated(URL, RegistryVerdictState.HTTP_ERROR, '500', now),
    /must carry the status/,
  );
  assertRefuses(
    () => RegistryVerdict.stated(URL, RegistryVerdictState.UNTRUSTED, 'nope', now),
    /must carry the chain failure reason/,
  );
  assertRefuses(
    () => RegistryVerdict.stated('', RegistryVerdictState.UNREACHABLE, 'timeout', now),
    /must name the registry/,
  );
  // A reason that contradicts the state it is filed under.
  assertRefuses(
    () => new RegistryVerdict(URL, RegistryVerdictState.UNTRUSTED, 'x', null,
      ChainFailureReason.UNSUPPORTED_ENVELOPE_FORMAT, now),
    /chain failure reason/,
  );
  // A status on a state that never answered.
  assertRefuses(
    () => new RegistryVerdict(URL, RegistryVerdictState.UNREACHABLE, 'timeout', 404, null, now),
    /only an 'http_error' verdict carries an HTTP status/,
  );
}

/** TEST8155: the wire form round-trips with its invariants intact. */
function test8155_registryVerdictWireRoundTrip() {
  const URL = 'https://cartridges.example/v1/manifest';
  const now = 1700000000;
  const verdict = RegistryVerdict.chainFailed(
    URL,
    ChainFailureReason.UNSUPPORTED_ENVELOPE_FORMAT,
    "envelope format 'other/1' is not implemented by this build",
    now,
  );
  assertEqual(verdict.state, RegistryVerdictState.UNVERIFIABLE);
  const decoded = RegistryVerdict.fromJSON(JSON.parse(JSON.stringify(verdict.toJSON())));
  assertEqual(decoded.state, verdict.state);
  assertEqual(decoded.chain_failure, verdict.chain_failure);
  assertEqual(decoded.detail, verdict.detail);
  assertEqual(decoded.registry_url, verdict.registry_url);
  assertEqual(decoded.permitsAttachment(), false);

  const http = RegistryVerdict.httpError(URL, 404, 'registry answered HTTP 404', now);
  assertEqual(http.http_status, 404);
  assertEqual(RegistryVerdict.fromJSON(http.toJSON()).http_status, 404);

  assertRefuses(
    () => RegistryVerdict.fromJSON({
      registry_url: URL, state: 'http_error', detail: 'answered badly',
      http_status: null, chain_failure: null, checked_at_unix_seconds: now,
    }),
    /must carry the status/,
  );
  assertRefuses(
    () => RegistryVerdict.fromJSON({
      registry_url: URL, state: 'flaky', detail: 'hm',
      http_status: null, chain_failure: null, checked_at_unix_seconds: now,
    }),
    /unknown registry verdict state/,
  );
}

/** TEST8157: the format discriminators are the library's, so no consumer can
 *  hold a divergent copy. A product rename that edits a client's private
 *  constant makes that client verify nothing while every other implementation
 *  keeps working — which is precisely what happened. */
function test8157_signatureFormatDiscriminatorsComeFromTheLibrary() {
  assertEqual(MANIFEST_SIG_FORMAT, 'machinefabric-manifest-sig/1');
  assertEqual(CHARTER_SIG_FORMAT, 'machinefabric-charter-sig/1');
  assertEqual(RELEASE_KEY_CERT_FORMAT, 'machinefabric-release-key-cert/1');
}

/** TEST8158: the attachment vocabulary names the situations apart. */
function test8158_attachmentKindsSeparateTheirSituations() {
  assertEqual(CartridgeAttachmentErrorKind.MISPLACED, 'misplaced');
  assertEqual(CartridgeAttachmentErrorKind.NOT_LISTED, 'not_listed');
  assertEqual(CartridgeAttachmentErrorKind.REGISTRY_UNVERIFIED, 'registry_unverified');
  assertEqual(CartridgeAttachmentErrorKind.DUPLICATE, 'duplicate');
  assert(
    CartridgeAttachmentErrorKind.BAD_INSTALLATION === undefined,
    'bad_installation meant two things with different remedies and is gone',
  );
  assert(
    CartridgeAttachmentErrorKind.REGISTRY_UNREACHABLE === undefined,
    'registry_unreachable claimed a cause it could not know and is gone',
  );
}


/**
 * TEST12597: every function of the proved model this mirror calls carries a proved claim.
 *
 * The model's package carries what is proved of each function it exports (its assurance
 * document, generated from ../formal): each one decides, equals or keeps what its claim says,
 * and none rests on an assumption about the host — the model needs none.
 */
function test12597_everyModelFunctionCarriesAProvedClaim() {
  assertEqual(ASSURANCE.facilities.length, 0, 'the model assumes nothing of the host');
  assertEqual(ASSURANCE.assumptions.length, 0, 'no assumptions');
  assert(ASSURANCE.exports.length > 0, 'the model exports functions');
  for (const e of ASSURANCE.exports) {
    assert(e.claims.length > 0, `${e.name} carries no claim`);
    assertEqual(e.assumptions.length, 0, `${e.name} rests on an assumption`);
    for (const name of e.claims) {
      const claim = ASSURANCE.claims.find((c) => c.name === name);
      assertEqual(claim.status, 'proved', name);
      assert(claim.subjects.includes(e.name), `${name} is about ${e.name}`);
    }
  }
  const dispatch = ASSURANCE.claims.find((c) => c.name === 'CapDAG.Exec.dispatch_decides');
  assertEqual(dispatch.relation, 'lungo.decides', 'dispatch decides');
  assertEqual(dispatch.specifications.join(','), 'CapDAG.serves', 'dispatch decides CapDAG.serves');
}

/**
 * TEST12166: every answer about media and caps is the proved model's.
 *
 * `capdag/formal` proves the rules have no holes — refinement is transitive,
 * equivalence is "the same tag set", a request with an unknown side is served
 * by exactly what serves some typed call it could become. Those are proofs
 * about the MODEL. What ties them to this implementation is `conformance.json`,
 * generated from the model (`lake exe conformance`), every row of which is
 * parsed with this mirror's own parser and must get the model's answer. The
 * same table runs in every mirror, so a mirror that drifts fails naming the row.
 */
function test12166_theImplementationIsTheProvedModel() {
  const table = JSON.parse(fs.readFileSync(
    path.join(here, '..', 'formal', 'conformance.json'), 'utf8'));
  const wrong = [];
  // Each distinct URN is parsed once: the table names a few hundred of them
  // across twenty thousand rows, and every parse makes its model values in
  // WebAssembly. Each ROW is still decided on its own.
  const parsed = (parse) => {
    const seen = new Map();
    return (text) => {
      if (!seen.has(text)) seen.set(text, parse(text));
      return seen.get(text);
    };
  };
  const media = parsed((text) => MediaUrn.fromString(text));
  const cap = parsed((text) => CapUrn.fromString(text));
  for (const row of table.refines) {
    const a = media(row.instance);
    const b = media(row.pattern);
    for (const [name, got, expected] of [
      ['refines', a.conformsTo(b), row.refines],
      ['meets', a.meets(b), row.meets],
      ['satisfies', a.satisfies(b), row.satisfies],
      ['may satisfy', a.maySatisfy(b), row.may_satisfy],
    ]) {
      if (got !== expected) wrong.push(`${row.instance} ${name} ${row.pattern}: model ${expected}, got ${got}`);
    }
  }
  for (const row of table.scores) {
    const got = media(row.urn).specificity();
    if (got !== row.score) wrong.push(`score ${row.urn}: model ${row.score}, got ${got}`);
  }
  const requestOf = parsed((text) => CapQuery.fromCall(cap(text)));
  const patternOf = parsed((text) => CapQuery.fromPattern(cap(text)));
  for (const row of table.dispatch) {
    const candidate = cap(row.candidate);
    const request = cap(row.request);
    const asked = requestOf(row.request);
    const grade = asked.grade(candidate);
    if (grade !== row.grade) wrong.push(`grade of ${row.candidate} for ${row.request}: model ${row.grade}, got ${grade}`);
    for (const [name, got, expected] of [
      ['dispatch', candidate.isDispatchable(request), row.dispatch],
      ['dispatch (query)', asked.admits(candidate), row.dispatch],
      ['may dispatch', candidate.mayDispatch(request), row.may_dispatch],
      ['may dispatch (query)', asked.mayAdmit(candidate), row.may_dispatch],
      ['accepts', candidate.accepts(request), row.accepts],
      ['accepts (query)', patternOf(row.candidate).admits(request), row.accepts],
      ['accepts (conforms)', request.conformsTo(candidate), row.accepts],
      ['equivalent', candidate.isEquivalent(request), row.equivalent],
      ['flows', candidate.flowsInto(request), row.flows],
    ]) {
      if (got !== expected) wrong.push(`${name}: ${row.candidate} / ${row.request}: model ${expected}, got ${got}`);
    }
  }
  assert(table.refines.length > 4000 && table.dispatch.length > 30000, 'the table is the full one');
  assert(wrong.length === 0, `${wrong.length} row(s) differ from the model, e.g.\n  ${wrong.slice(0, 8).join('\n  ')}`);
}

function modelTable() {
  return JSON.parse(fs.readFileSync(path.join(here, '..', 'formal', 'conformance.json'), 'utf8'));
}

/**
 * TEST7123: the cap URN parser refuses a cap exactly when the model says it
 * cannot be declared, and for the reason the model gives: the bare top form,
 * or an effect=none cap whose input is not inside its output. Every other cap
 * over every effect, patch included, parses.
 */
function test7123_admissibilityIsTheModels() {
  const rows = modelTable().admissible;
  assertEqual(rows.length, 500, 'every cap over the directions, cap-tags and effects');
  const wrong = [];
  for (const row of rows) {
    let got = null;
    try {
      CapUrn.fromString(row.cap);
    } catch (error) {
      if (!(error instanceof CapUrnError) || error.code !== ErrorCodes.ILLEGAL_DECLARATION) {
        got = `refused, not as illegal: ${error.message}`;
      } else if (error.message.startsWith('illegal bare top cap')) {
        got = 'bare_top';
      } else if (error.message.startsWith('effect=none requires declared input')) {
        got = 'none_not_inside';
      } else {
        got = `refused: ${error.message}`;
      }
    }
    if (got !== row.illegal) wrong.push(`${row.cap}: model ${row.illegal}, got ${got}`);
  }
  assert(wrong.length === 0, `${wrong.length} of ${rows.length} row(s) differ from the model, e.g.\n  ${wrong.slice(0, 8).join('\n  ')}`);
}

/**
 * TEST7124: what a file is, decided through the detection module as a host
 * runs it: which candidates stand, given what their rules say of the content,
 * the consulted adapters and what their cartridges claimed; which two standing
 * candidates no file is both refuse the file, and whether its bytes prove
 * them; which of those that stand each line of refinement keeps; and which of
 * the kept a host that cannot ask takes. The content is one byte, so a rule of
 * at least one byte is met and a rule of at least two is not.
 */
function test7124_detectionIsTheModels() {
  const rows = modelTable().detect;
  assertEqual(rows.length, (9 + 81 + 9) * 2 * 4, 'every rule, owner and claim set over the three lists');
  const content = { bytes: new Uint8Array([0x78]), whole: true };
  const rules = { unruled: null, met: { min_length: 1 }, unmet: { min_length: 2 } };
  const wrong = [];
  for (const row of rows) {
    const candidates = row.candidates.map((c) => ({ urn: MediaUrn.fromString(c.urn), validation: rules[c.rules] }));
    const verdict = {
      owners: row.owners.map((u) => MediaUrn.fromString(u)),
      claimed: row.claims.map((u) => MediaUrn.fromString(u)),
    };
    const standing = survivingCandidates(content, candidates, verdict);
    if (standing.refused || row.refusal !== null) {
      const refused = standing.refused;
      if (!refused || row.refusal === null) {
        wrong.push(`${JSON.stringify(row)}: ${JSON.stringify(standing)}`);
        continue;
      }
      const [i, j] = row.refusal;
      if (refused.first !== candidates[i].urn || refused.second !== candidates[j].urn || refused.proven !== row.proven[i]) {
        wrong.push(`${JSON.stringify(row)}: refused ${refused.first} or ${refused.second} (proven ${refused.proven})`);
      }
      continue;
    }
    const survivors = standing.stand;
    const stands = candidates.map((c) => survivors.includes(c.urn));
    if (JSON.stringify(stands) !== JSON.stringify(row.stands)) {
      wrong.push(`${JSON.stringify(row)}: stands ${JSON.stringify(stands)}`);
      continue;
    }
    const kept = settle(survivors);
    const mostSpecific = survivors.map((s) => kept.includes(s.toString()));
    if (JSON.stringify(mostSpecific) !== JSON.stringify(row.most_specific) ||
        kept.length !== row.most_specific.filter(Boolean).length) {
      wrong.push(`${JSON.stringify(row)}: kept ${JSON.stringify(kept)}`);
      continue;
    }
    const primary = primaryMedia(kept);
    const expected = row.primary === null ? null : kept[row.primary];
    if (primary !== expected) wrong.push(`${JSON.stringify(row)}: primary ${primary}`);
  }
  assert(wrong.length === 0, `${wrong.length} of ${rows.length} row(s) differ from the model, e.g.\n  ${wrong.slice(0, 8).join('\n  ')}`);
}

/**
 * TEST7330: media URNs are put in the model's structural order, read from what
 * they say and never from their text: every pair of the media space, and two
 * URNs whose text sorts the other way from their keys, compare as the model
 * orders them.
 */
function test7330_structuralOrderIsTheModels() {
  const rows = modelTable().media_order;
  assert(rows.length > 0, "the model's table has no media_order rows");
  const names = { '-1': 'lt', '0': 'eq', '1': 'gt' };
  const wrong = [];
  for (const row of rows) {
    const got = names[String(MediaUrn.fromString(row.a).structuralCmp(MediaUrn.fromString(row.b)))];
    if (got !== row.order) wrong.push(`${row.a} vs ${row.b}: model ${row.order}, got ${got}`);
  }
  assert(wrong.length === 0, `${wrong.length} of ${rows.length} row(s) differ from the model, e.g.\n  ${wrong.slice(0, 8).join('\n  ')}`);
}

const KIND_PROSE = 'media:enc=utf8;ext=txt;text=prose';
const KIND_PIP = 'media:enc=utf8;ext=txt;text=pip-requirements';
const PIP_PATTERN = '^(?:[A-Za-z0-9][A-Za-z0-9._-]*(?:[<>=!~]=?[^\\s]+)?\\s*(?:#.*)?\\n?)+$';
const KIND_TYPESCRIPT = 'media:enc=utf8;ext=typescript';
const KIND_TRANSPORT_STREAM = 'media:ext=ts;video';
const KIND_JSON = 'media:enc=utf8;ext=json;fmt=json';
const KIND_JSON_RECORD = 'media:enc=utf8;ext=json;fmt=json;record';
const KIND_JSON_LIST = 'media:enc=utf8;ext=json;fmt=json;list';
const KIND_JSON_RECORDS = 'media:enc=utf8;ext=json;fmt=json;list;record';

const unruledKind = urn => ({ urn: MediaUrn.fromString(urn), validation: null });
const patternedKind = (urn, pattern) => ({ urn: MediaUrn.fromString(urn), validation: { pattern } });
const verdictOf = (owners = [], claimed = []) => ({
  owners: owners.map(u => MediaUrn.fromString(u)),
  claimed: claimed.map(u => MediaUrn.fromString(u)),
});
const bytesOf = text => ({ bytes: new TextEncoder().encode(text), whole: true });

function standingTexts(content, candidates, verdict) {
  const standing = survivingCandidates(content, candidates, verdict);
  assert(!standing.refused, `the file is not refused: ${JSON.stringify(standing.refused)}`);
  return standing.stand.map(u => u.toString());
}

function refusedTexts(content, candidates, verdict) {
  const { refused } = survivingCandidates(content, candidates, verdict);
  assert(refused, 'the file is refused');
  return [refused.first.toString(), refused.second.toString(), refused.proven];
}

/** A registry whose manifest names `kinds`, each a file type of `extension`. */
async function kindsRegistry(extension, ...kinds) {
  const definitions = {};
  for (const kind of kinds) definitions[kind] = fileTypeJSON(kind, kind, 'application/octet-stream', [extension]);
  return (await fileMediaRegistry(definitions)).client;
}

// TEST7331: an extension's file types are listed in the structural order of
// their URNs, never by their text: of two equally specific types whose URNs'
// text sorts the other way (`file-path` before `file;` as text, `file` before
// `file-path` as a key), the one whose tags say less first comes first, and a
// host that cannot ask takes it.
async function test7331_fileTypesOfAnExtensionAreInStructuralOrder() {
  const client = await kindsRegistry('foo', 'media:ext=foo;file-path;sample', 'media:ext=foo;file;sample');
  const urns = await fileMediaUrns(client, 'foo');
  const first = MediaUrn.fromString('media:ext=foo;file;sample').toString();
  const second = MediaUrn.fromString('media:ext=foo;file-path;sample').toString();
  assert(second < first, "the URNs' text sorts the other way");
  assertSameList(urns, [first, second], 'structural order');
  assertEqual(primaryMedia(urns), first, 'of two equally specific types, the structurally first is the primary');
}

// TEST7332: a `.txt` is presumed prose by its extension, and what its bytes
// prove outweighs that presumption: content pip requirements' pattern matches
// is pip requirements alone, and any other `.txt` (prose, empty) is prose
// alone. The two are values of one key, so no file is both.
function test7332_aProvenKindOutweighsThePresumptionItIsDisjointFrom() {
  const candidates = [unruledKind(KIND_PROSE), patternedKind(KIND_PIP, PIP_PATTERN)];
  assertSameList(standingTexts(bytesOf('requests==2.31.0\nnumpy>=1.26\n'), candidates, verdictOf()), [KIND_PIP],
    'a requirements file is pip requirements alone');
  for (const prose of ['Dear reader, this is a note.\n', '']) {
    assertSameList(standingTexts(bytesOf(prose), candidates, verdictOf()), [KIND_PROSE], `${JSON.stringify(prose)} is prose alone`);
  }
}

// TEST7333: an owned candidate a consulted cartridge claims is proven, so the
// presumption disjoint from it falls; unclaimed, it does not stand and the
// presumption does.
function test7333_aClaimedCandidateMakesThePresumptionFall() {
  const candidates = [unruledKind(KIND_PROSE), unruledKind(KIND_PIP)];
  assertSameList(standingTexts(bytesOf('requests\n'), candidates, verdictOf([KIND_PIP], [KIND_PIP])), [KIND_PIP], 'claimed');
  assertSameList(standingTexts(bytesOf('requests\n'), candidates, verdictOf([KIND_PIP])), [KIND_PROSE], 'unclaimed');
}

// TEST7334: two candidates of one extension that no file is at once, neither
// ruled nor owned, both stand on the extension alone: detection refuses the
// file, naming both, rather than calling it two things.
async function test7334_twoUnprovenDisjointCandidatesRefuseTheFile() {
  const client = await kindsRegistry('ts', KIND_TYPESCRIPT, KIND_TRANSPORT_STREAM);
  const dir = fileMediaTempDir();
  try {
    const filePath = writeFileIn(dir, 'main.ts', 'export const x = 1;\n');
    let refused = null;
    try {
      await detectFileMedia(filePath, client, new NoAdapters(), new NoInvoker());
    } catch (error) {
      refused = error;
    }
    assert(refused instanceof FileMediaError && refused.code === FileMediaErrorCodes.TWO_KINDS,
      `refused as two kinds, got ${refused}`);
    assertSameList([refused.first, refused.second, refused.proven], [KIND_TYPESCRIPT, KIND_TRANSPORT_STREAM, false], 'the two kinds');
    assertEqual(refused.message,
      `${filePath} could be '${KIND_TYPESCRIPT}' or '${KIND_TRANSPORT_STREAM}': nothing in its bytes proves either, and no file is both`,
      'the refusal names both');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// TEST7335: of two disjoint candidates of one extension, the one a consulted
// cartridge owns and claims stands alone.
function test7335_aClaimSettlesTwoDisjointCandidates() {
  const candidates = [unruledKind(KIND_TYPESCRIPT), unruledKind(KIND_TRANSPORT_STREAM)];
  assertSameList(standingTexts({ bytes: new Uint8Array([0x47]), whole: true }, candidates, verdictOf([KIND_TRANSPORT_STREAM], [KIND_TRANSPORT_STREAM])),
    [KIND_TRANSPORT_STREAM], 'the claimed kind');
}

// TEST7336: two disjoint candidates whose content rules the file both meets:
// its evidence contradicts itself, and the file is refused, naming both as
// proven.
function test7336_twoProvenDisjointCandidatesRefuseTheFile() {
  const candidates = [patternedKind(KIND_PROSE, '.'), patternedKind(KIND_PIP, PIP_PATTERN)];
  assertSameList(refusedTexts(bytesOf('requests\n'), candidates, verdictOf()), [KIND_PROSE, KIND_PIP, true], 'both proven');
}

// TEST7337: a cartridge that owns two disjoint candidates and claims both
// proves two things no file is: the file is refused, naming both as proven.
function test7337_aCartridgeClaimingTwoDisjointKindsRefusesTheFile() {
  const candidates = [unruledKind(KIND_JSON_LIST), unruledKind(KIND_JSON_RECORD)];
  assertSameList(refusedTexts(bytesOf('{}'), candidates, verdictOf([KIND_JSON], [KIND_JSON_RECORD, KIND_JSON_LIST])),
    [KIND_JSON_LIST, KIND_JSON_RECORD, true], 'both claimed');
}

// TEST7338: candidates and claims are complete kinds. With the four JSON file
// types owned by an adapter of `media:enc=utf8;ext=json;fmt=json`, the claim of
// a record proves the record alone: read complete, the bare JSON file type is
// JSON that is neither a list nor a record, which a record is not, so it does
// not stand.
function test7338_aClaimProvesOnlyTheKindItNames() {
  const candidates = [KIND_JSON, KIND_JSON_LIST, KIND_JSON_RECORDS, KIND_JSON_RECORD].map(unruledKind);
  assertSameList(standingTexts(bytesOf('{"a": 1}'), candidates, verdictOf([KIND_JSON], [KIND_JSON_RECORD])), [KIND_JSON_RECORD],
    'the record alone');
}

// TEST7339: before its content is read, a file of an extension may be any of
// the extension's kinds: each, read complete, is a base, and every one is
// listed, in the candidates' order.
async function test7339_extensionMediaListsEveryKindOfTheExtension() {
  const client = await kindsRegistry('json', KIND_JSON, KIND_JSON_RECORD, KIND_JSON_LIST, KIND_JSON_RECORDS);
  assertSameList(await extensionMedia('json', client), [KIND_JSON, KIND_JSON_LIST, KIND_JSON_RECORDS, KIND_JSON_RECORD],
    'every kind, in structural order');
}

// TEST7411: a file known by its name alone is the join of its extension's
// kinds, never one of them: a .txt that may be prose, which nothing rules, or
// pip requirements, which a pattern proves, is either, and so
// text=prose|pip-requirements, whose every shape is a file type. Of the two
// equally specific kinds no order picks one. A single kind is itself.
async function test7411_aFileByItsExtensionAloneIsTheJoinOfItsKinds() {
  const client = (await fileMediaRegistry({
    [KIND_PROSE]: fileTypeJSON(KIND_PROSE, KIND_PROSE, 'application/octet-stream', ['txt']),
    [KIND_PIP]: fileTypeJSON(KIND_PIP, KIND_PIP, 'application/octet-stream', ['txt'], { validation: { pattern: PIP_PATTERN } }),
    [KIND_JSON]: fileTypeJSON(KIND_JSON, KIND_JSON, 'application/octet-stream', ['json']),
  })).client;

  const txt = await extensionType('TXT', client);
  assert(txt.isEquivalent(MediaUrn.fromString('media:enc=utf8;ext=txt;text=prose|pip-requirements')), txt.toString());
  assert(!txt.isEquivalent(MediaUrn.fromString(KIND_PROSE)) && !txt.isEquivalent(MediaUrn.fromString(KIND_PIP)),
    `neither kind is what it is: ${txt}`);
  const json = await extensionType('json', client);
  assert(json.isEquivalent(MediaUrn.fromString(KIND_JSON)), json.toString());
  const unknown = await refusedDetection(extensionType('zzzz', client), FileMediaErrorCodes.UNKNOWN_EXTENSION, '.zzzz');
  assertEqual(unknown.extension, 'zzzz', 'the extension is named');
}

// TEST7412: an extension whose kinds join to a type with a shape that is no
// file type names no source, and is refused naming its kinds: a .ts is
// TypeScript or an MPEG transport stream, and their join is open at every key
// where the two differ, so one of its shapes is UTF-8 text with ext=ts, which
// no file type is.
async function test7412_anExtensionWhoseJoinIsNoFileTypeNamesNoSource() {
  const client = await kindsRegistry('ts', KIND_TS_SOURCE, KIND_TS_STREAM);

  const refused = await refusedDetection(extensionType('ts', client), FileMediaErrorCodes.NAMES_NO_SOURCE, '.ts');
  assertEqual(refused.extension, 'ts', 'the extension is named');
  assertSameList(refused.kinds.map(kind => kind.toString()), [KIND_TS_SOURCE, KIND_TS_STREAM], 'both kinds are named');
  const join = MediaUrn.leastUpperBound([MediaUrn.fromString(KIND_TS_SOURCE), MediaUrn.fromString(KIND_TS_STREAM)]);
  assert(refused.join.isEquivalent(join), refused.join.toString());
  assertEqual(refused.message,
    `a .ts file names no source: by its extension alone it is one of '${KIND_TS_SOURCE}' and '${KIND_TS_STREAM}', ` +
    `whose join '${refused.join}' has a shape that is no file type`, 'the refusal');
}

const KIND_DAT_TEXT = 'media:enc=utf8;ext=dat';
const KIND_DAT_BINARY = 'media:ext=dat;packed';

// TEST7340: what a kind says of its encoding, its bytes show. A kind that says
// enc=utf8 is refuted by bytes that are no UTF-8, whatever rules it declares,
// so the other kind of its extension stands alone; UTF-8 bytes prove nothing,
// and the two kinds, unproven, refuse the file. A character the read window of
// a longer file divides at its end is the window's, not the encoding's; the
// same cut ending a whole file is no UTF-8.
function test7340_aKindSayingUtf8IsRefutedByBytesThatAreNoUtf8() {
  const binary = { bytes: new Uint8Array([0xff, 0xfe, 0x00]), whole: true };
  const candidates = [unruledKind(KIND_DAT_TEXT), unruledKind(KIND_DAT_BINARY)];
  assertSameList(standingTexts(binary, candidates, verdictOf()), [KIND_DAT_BINARY], 'bytes that are no UTF-8');
  assertSameList(refusedTexts(bytesOf('plain words'), candidates, verdictOf()), [KIND_DAT_TEXT, KIND_DAT_BINARY, false],
    'UTF-8 bytes refute nothing and prove nothing');
  const ruled = [patternedKind(KIND_DAT_TEXT, '.*'), unruledKind(KIND_DAT_BINARY)];
  assertSameList(standingTexts(binary, ruled, verdictOf()), [KIND_DAT_BINARY],
    'a pattern the kind declares does not save it from bytes that are no UTF-8');
  const cut = new Uint8Array([0x63, 0x61, 0x66, 0xc3]);
  const textAlone = [unruledKind(KIND_DAT_TEXT)];
  assertSameList(standingTexts({ bytes: cut, whole: false }, textAlone, verdictOf()), [KIND_DAT_TEXT],
    'the window of a longer file divides a character at its end');
  assertSameList(standingTexts({ bytes: cut, whole: true }, textAlone, verdictOf()), [],
    'a whole file ending in half a character is no UTF-8');
}

// TEST7341: through detection of real files: a UTF-8 file longer than the read
// window, whose window ends inside a character, is detected as its UTF-8 kind;
// the same window's bytes as a whole file end in half a character, are no
// UTF-8, and are none of the extension's kinds.
async function test7341_aCharacterTheWindowDividesIsTheWindows() {
  const client = await kindsRegistry('dat', KIND_DAT_TEXT);
  const { MAX_CONTENT_INSPECTION_BYTES } = capdagModule;
  const longer = new Uint8Array(MAX_CONTENT_INSPECTION_BYTES + 2);
  longer.fill(0x61, 0, MAX_CONTENT_INSPECTION_BYTES - 1);
  longer.set([0xc3, 0xa9, 0x62], MAX_CONTENT_INSPECTION_BYTES - 1);
  const dir = fileMediaTempDir();
  try {
    const longPath = path.join(dir, 'long.dat');
    fs.writeFileSync(longPath, longer);
    const found = await detectFileMedia(longPath, client, new NoAdapters(), new NoInvoker());
    assertSameList(found.media, [KIND_DAT_TEXT], 'a character the window divides is the window\'s');
    const cutPath = path.join(dir, 'cut.dat');
    fs.writeFileSync(cutPath, longer.subarray(0, MAX_CONTENT_INSPECTION_BYTES));
    let refused = null;
    try {
      await detectFileMedia(cutPath, client, new NoAdapters(), new NoInvoker());
    } catch (error) {
      refused = error;
    }
    assert(refused instanceof FileMediaError && refused.code === FileMediaErrorCodes.INSPECTION_FAILED,
      `a whole file ending in half a character is no UTF-8, got ${refused}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// TEST7343: only a valid sequence the window cuts short is the window's: a
// lead byte that begins a sequence, followed by fewer bytes than it needs, each
// in its lead's range. A window ending in a byte that begins no sequence (FF,
// F5, C0) or in a lead followed by a byte outside its range (E0 80, ED A0,
// F0 80, F4 90) is no UTF-8, and a kind saying enc=utf8 does not stand on it.
function test7343_onlyAValidSequenceTheWindowCutsIsTheWindows() {
  const textAlone = [unruledKind(KIND_DAT_TEXT)];
  const window = tail => ({ bytes: new Uint8Array([0x63, 0x61, 0x66, ...tail]), whole: false });
  const hex = tail => tail.map(b => b.toString(16)).join(' ');
  for (const tail of [[0xc3], [0xe0, 0xa0], [0xed, 0x9f], [0xf0, 0x90, 0x80], [0xf4, 0x8f, 0xbf]]) {
    assertSameList(standingTexts(window(tail), textAlone, verdictOf()), [KIND_DAT_TEXT],
      `${hex(tail)} begins a character the window divides`);
  }
  for (const tail of [[0xff], [0xf5], [0xc0], [0xe0, 0x80], [0xed, 0xa0], [0xf0, 0x80], [0xf4, 0x90]]) {
    assertSameList(standingTexts(window(tail), textAlone, verdictOf()), [],
      `${hex(tail)} begins no character, so the window is no UTF-8`);
  }
}

const KIND_TS_SOURCE = 'media:code;enc=utf8;ext=typescript;typescript';
const KIND_TS_STREAM = 'media:ext=ts;video';
const signedKind = (urn, signature) => ({ urn: MediaUrn.fromString(urn), validation: { signature } });

/** `packets` 188-byte packets, each opening with the sync byte 0x47 and filled with bytes that are no UTF-8. */
function transportStream(packets) {
  const bytes = new Uint8Array(packets * 188).fill(0xff);
  for (let i = 0; i < packets; i += 1) bytes[i * 188] = 0x47;
  return bytes;
}

// TEST7342: a byte signature is judged on a file's raw bytes: met when its
// bytes stand at its offset and at every stride after it whose whole signature
// the bytes read hold, unmet when one is missing or the bytes are shorter than
// offset and signature. So of `.ts`'s two kinds, an MPEG transport stream is the
// stream alone, a UTF-8 file is TypeScript, the presumption, alone, and bytes
// that are neither are no kind of `.ts`. A malformed signature is an error
// naming its definition and the field; a value is held to a signature by its
// UTF-8 bytes.
function test7342_aByteSignatureTellsATransportStreamFromTypescript() {
  const whole = bytes => ({ bytes, whole: true });
  const ts = { hex: '47', offset: 0, stride: 188 };
  const candidates = [unruledKind(KIND_TS_SOURCE), signedKind(KIND_TS_STREAM, ts)];
  const stream = transportStream(4);
  assertSameList(standingTexts(whole(stream), candidates, verdictOf()), [KIND_TS_STREAM], 'a transport stream');
  const broken = stream.slice();
  broken[188 * 2] = 0x00;
  assertSameList(standingTexts(whole(broken), candidates, verdictOf()), [],
    'a packet without its sync byte: neither a stream nor UTF-8');
  assertSameList(standingTexts(whole(transportStream(3).subarray(0, 188 * 2 + 40)), candidates, verdictOf()), [KIND_TS_STREAM],
    'a stream cut inside a packet is judged by what the bytes hold');
  assertSameList(standingTexts(bytesOf('export const x = 1;\n'), candidates, verdictOf()), [KIND_TS_SOURCE], 'TypeScript');
  assertSameList(standingTexts(whole(new Uint8Array(0)), [signedKind(KIND_TS_STREAM, ts)], verdictOf()), [],
    'bytes shorter than offset and signature do not hold it');
  assertSameList(standingTexts(whole(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d])),
    [signedKind(KIND_TS_STREAM, { hex: '89504e47', offset: 0 })], verdictOf()), [KIND_TS_STREAM],
    'without a stride the signature stands once, at its offset');
  for (const [signature, field] of [[{ hex: '4g', offset: 0 }, "signature.hex '4g'"], [{ hex: '4', offset: 0 }, "signature.hex '4'"],
    [{ hex: '4A', offset: 0 }, "signature.hex '4A'"], [{ hex: '47', offset: 0, stride: 0 }, "signature.stride '0'"]]) {
    let refused = null;
    try {
      survivingCandidates(whole(stream), [signedKind(KIND_TS_STREAM, signature)], verdictOf());
    } catch (error) {
      refused = error;
    }
    assert(refused && refused.message.includes(KIND_TS_STREAM) && refused.message.includes(field), `a malformed signature is refused naming ${field}: ${refused}`);
  }
  const held = { signature: { hex: '4d5a', offset: 0 } };
  assertEqual(validationViolation(held, 'MZ90'), null, 'a string is held to it by its UTF-8 bytes');
  assertEqual(validationViolation(held, 'ZM'), "signature '4d5a' at 0", 'a string without it');
  assertEqual(validationViolation(held, 3), "signature '4d5a' at 0", 'no other value bears one');
}

// TEST7344: a byte signature is read as a definition declares it: a stride of
// null is no stride, so the signature stands once, at its offset, and a value
// breaking it is told so without a stride; a field a signature does not have,
// and a signature without its hex or offset, are refused, naming the field.
function test7344_aByteSignatureIsReadStrictly() {
  const read = signature => JSON.parse(`{"signature": ${signature}}`);
  const once = read('{"hex": "47", "offset": 0, "stride": null}');
  const stream = { urn: MediaUrn.fromString(KIND_TS_STREAM), validation: once };
  assertSameList(standingTexts({ bytes: new Uint8Array([0x47, 0xff, 0xff]), whole: true }, [stream], verdictOf()), [KIND_TS_STREAM],
    'the signature stands once, at its offset');
  assertEqual(validationViolation(once, 'G'), null, 'a stride of null is no stride');
  assertEqual(validationViolation(once, 'x'), "signature '47' at 0", 'told without a stride');
  for (const [signature, field] of [['{"hex": "47", "offset": 0, "strides": 188}', 'strides'], ['{"hex": "47"}', 'offset'],
    ['{"offset": 0}', 'hex']]) {
    let refused = null;
    try {
      survivingCandidates({ bytes: new Uint8Array([0x47]), whole: true },
        [{ urn: MediaUrn.fromString(KIND_TS_STREAM), validation: read(signature) }], verdictOf());
    } catch (error) {
      refused = error;
    }
    assert(refused && refused.message.includes(field), `a signature ${signature} is refused naming ${field}: ${refused}`);
  }
}

// Run the tests
runTests()
  .then(() => process.exit(0))
  .catch(error => {
    console.error('\nERR Test failed:', error.message);
    process.exit(1);
  });
