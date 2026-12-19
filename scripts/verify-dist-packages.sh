#!/usr/bin/env bash
# Verifies every package that publishes compiled dist (publishConfig.exports):
# packs all of them through the same script the release uses, inspects each
# tarball, installs all tarballs into ONE scratch consumer outside the repo
# (internal @cosmicdrift deps forced onto the local tarballs), then imports
# every subpath under Node and Bun. Subpaths listed in `kumiko.bunOnlyExports`
# are the only ones allowed to fail under Node; `kumiko.optionalPeerExports` must
# fail on both runtimes with "<peer> is not installed." because the peer is not installed.
# `kumiko.metroOnlyExports` load in a React Native app only; a second consumer bundles them with Metro.
set -euo pipefail

repo_root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$repo_root"

scratch="$(mktemp -d)"
trap 'rm -rf "$scratch"' EXIT

fail() { echo "x $*" >&2; exit 1; }

has_publish_exports() {
  [[ "$(jq -r '.private // false' "$1")" != "true" ]] &&
    [[ "$(jq -r '.publishConfig.exports // empty | type' "$1")" = "object" ]]
}

problems=()
names=()
dirs=()
tarballs=()
for pkg_json in packages/*/package.json; do
  has_publish_exports "$pkg_json" || continue
  pkg_dir="$(cd "$(dirname "$pkg_json")" && pwd)"
  name="$(jq -r .name "$pkg_json")"
  echo "== pack $name" >&2

  # publishConfig.exports is a hand-kept copy; a subpath only added to `exports` would pass workspace and CI yet be missing for consumers.
  jq -e '(.exports | keys) == (.publishConfig.exports | keys)' "$pkg_json" >/dev/null \
    || fail "$name: exports and publishConfig.exports declare different subpaths"

  tarball="$(bash scripts/pack-with-publish-config.sh "$pkg_dir")"
  tarball_path="$scratch/$tarball"
  mv "$pkg_dir/$tarball" "$tarball_path"

  listing="$(tar -tzf "$tarball_path")"
  if grep -q '__tests__' <<<"$listing"; then fail "$name: tarball contains __tests__"; fi

  # A `files` entry under src/ (exact file, directory prefix or `*` glob) is intentionally shipped as source.
  allowed_src="$(jq -r '.files[] | select(startswith("src/"))' "$pkg_json")"
  stray_src=""
  while IFS= read -r entry; do
    [[ -n "$entry" ]] || continue
    allowed=0
    while IFS= read -r prefix; do
      [[ -n "$prefix" ]] || continue
      if [[ "$entry" = "package/$prefix" ]] || [[ "$entry" == "package/${prefix%/}/"* ]] || [[ "$entry" == package/$prefix ]]; then allowed=1; break; fi
    done <<<"$allowed_src"
    [[ "$allowed" -eq 1 ]] || stray_src+="$entry"$'\n'
  done < <(grep -E '^package/src/.*[^/]$' <<<"$listing" | grep -vxF 'package/src/changes.json' || true)
  [[ -z "$stray_src" ]] || fail "$name: tarball contains source files: $(head -n3 <<<"$stray_src" | tr '\n' ' ')"

  packed_json="$(tar -xzOf "$tarball_path" package/package.json)"
  jq -e --slurpfile source "$pkg_json" '.exports == $source[0].publishConfig.exports' <<<"$packed_json" >/dev/null \
    || fail "$name: tarball exports differ from publishConfig.exports"

  while IFS= read -r target; do
    grep -qxF "package/${target#./}" <<<"$listing" || fail "$name: export target $target missing in tarball"
  done < <(jq -r '.exports | .. | strings' <<<"$packed_json" | sort -u)

  # Literal `files` entries (no glob, no negation, not shipped source) must exist in the tarball as a file or a directory prefix.
  while IFS= read -r entry; do
    [[ -n "$entry" ]] || continue
    entry="${entry#./}"
    entry="${entry%/}"
    if ! grep -qxF "package/$entry" <<<"$listing" && ! awk -v prefix="package/$entry/" 'index($0, prefix) == 1 { found = 1 } END { exit !found }' <<<"$listing"; then
      problems+=("$name: lists $entry in files but the tarball has none")
    fi
  done < <(jq -r '(.files // [])[] | select((contains("*") | not) and (startswith("!") | not) and (startswith("src/") | not))' "$pkg_json")

  # Resolved or dynamically imported at runtime, so a missing declaration only breaks consumers; a consumer install hoists everything and hides it here.
  unpacked="$(mktemp -d "$scratch/scan.XXXXXX")"
  tar -xzf "$tarball_path" -C "$unpacked"
  while IFS= read -r used; do
    [[ "$used" != "$name" ]] || continue
    jq -e --arg d "$used" '[.dependencies, .peerDependencies, .optionalDependencies] | map(. // {} | has($d)) | any' <<<"$packed_json" >/dev/null \
      || problems+=("$name: dist resolves $used at runtime but does not declare it")
  done < <(grep -rhoE --include='*.js' "(resolveSync|require\.resolve|import)\([\"']@cosmicdrift/kumiko-[a-z0-9-]+" "$unpacked/package/dist" 2>/dev/null | grep -oE '@cosmicdrift/kumiko-[a-z0-9-]+' | sort -u || true)

  names+=("$name")
  dirs+=("$pkg_dir")
  tarballs+=("$tarball_path")
done

[[ "${#names[@]}" -gt 0 ]] || fail "no package with publishConfig.exports found"

# kumiko-testing ships TS source (no dist) and is reached from the `*/testing` subpaths of other packages; it is installed so Bun can load them, but not import-checked itself.
testing_dir="$repo_root/packages/testing"
testing_tarball="$(cd "$testing_dir" && bun pm pack --quiet | grep -E '\.tgz$' | tail -n1)"
[[ -n "$testing_tarball" ]] || fail "pack produced no tarball for $testing_dir"
mv "$testing_dir/$testing_tarball" "$scratch/$testing_tarball"

# kumiko-guards is source-only too (dev-server managed-files and the testing preload reach it).
guards_dir="$repo_root/packages/guards"
guards_tarball="$(cd "$guards_dir" && bun pm pack --quiet | grep -E '\.tgz$' | tail -n1)"
[[ -n "$guards_tarball" ]] || fail "pack produced no tarball for $guards_dir"
mv "$guards_dir/$guards_tarball" "$scratch/$guards_tarball"

consumer="$scratch/consumer"
mkdir -p "$consumer"
deps="$(jq -n --arg t "file:$scratch/$testing_tarball" --arg g "file:$scratch/$guards_tarball" '{"@cosmicdrift/kumiko-testing": $t, "@cosmicdrift/kumiko-guards": $g}')"
for i in "${!names[@]}"; do
  deps="$(jq --arg n "${names[$i]}" --arg t "file:${tarballs[$i]}" '.[$n] = $t' <<<"$deps")"
done
# A real consumer installs the required peers itself (e.g. tailwindcss for renderer/web/theme-plugin) and @types/react for its own JSX.
peers='{}'
for pkg_dir in "${dirs[@]}"; do
  peers="$(jq --argjson peers "$peers" '$peers + ((.peerDependencies // {}) as $p | (.peerDependenciesMeta // {}) as $m | $p | with_entries(select($m[.key].optional != true)))' "$pkg_dir/package.json")"
done
jq -n --argjson deps "$deps" --argjson peers "$peers" '{type: "module", private: true, dependencies: ({"@types/react": "^19.2.14", "@types/react-dom": "^19.2.3", "@types/node": "^24"} + $peers + $deps), overrides: $deps}' >"$consumer/package.json"
(cd "$consumer" && bun install --omit peer >&2)

# An optional peer that got installed would turn the clean-failure check below into a false negative.
for pkg_dir in "${dirs[@]}"; do
  while IFS= read -r peer; do
    [[ -n "$peer" ]] || continue
    [[ ! -e "$consumer/node_modules/$peer" ]] \
      || problems+=("optional peer $peer got installed in the consumer; the check cannot prove its subpaths fail cleanly")
  done < <(jq -r '.kumiko.optionalPeerExports // {} | .[]' "$pkg_dir/package.json")
done

for i in "${!names[@]}"; do
  name="${names[$i]}"
  installed="$consumer/node_modules/$name"
  { [[ -d "$installed" ]] && [[ ! -L "$installed" ]]; } || fail "$name: installed package is not a real directory"
done

# A registry copy nested under another package means the tarball override did not win.
nested="$(find "$consumer/node_modules/@cosmicdrift" -mindepth 3 -maxdepth 3 -path '*/node_modules/@cosmicdrift' 2>/dev/null || true)"
[[ -z "$nested" ]] || fail "nested @cosmicdrift copies inside installed packages: $nested"

# Every installed @cosmicdrift package that publishes dist locally must have its dist exports installed.
for installed in "$consumer"/node_modules/@cosmicdrift/*; do
  installed_name="$(jq -r .name "$installed/package.json")"
  for local_json in packages/*/package.json; do
    [[ "$(jq -r .name "$local_json")" = "$installed_name" ]] || continue
    has_publish_exports "$local_json" || continue
    jq -e --slurpfile source "$local_json" '.exports == $source[0].publishConfig.exports' "$installed/package.json" >/dev/null \
      || fail "$installed_name: installed exports differ from publishConfig.exports"
  done
done

# server-runtime resolves the renderer's web stylesheet from its own location; this must work from the installed layout.
if [[ -d "$consumer/node_modules/@cosmicdrift/kumiko-server-runtime" ]] && [[ -d "$consumer/node_modules/@cosmicdrift/kumiko-renderer" ]]; then
  (cd "$consumer" && bun -e 'import { existsSync } from "node:fs"; const p = Bun.resolveSync("@cosmicdrift/kumiko-renderer/web/styles.css", "./node_modules/@cosmicdrift/kumiko-server-runtime"); if (!existsSync(p)) process.exit(1)') \
    || problems+=("server-runtime: @cosmicdrift/kumiko-renderer/web/styles.css does not resolve from the installed package")
fi

# The published stylesheet finds class names only through its @source lines; a wrong path in the installed layout compiles fine but ships unstyled UI. Compile it from the installed package and look for one class from the web layer and one that exists only in the renderer's compiled dist.
renderer_pkg="$consumer/node_modules/@cosmicdrift/kumiko-renderer"
if [[ -d "$renderer_pkg/dist" ]]; then
  tailwind_bin="$repo_root/node_modules/.bin/tailwindcss"
  compiled_css="$scratch/compiled-styles.css"
  # The CLI also auto-detects sources from its cwd; from the repo root that finds every class in the workspace and masks a broken @source.
  tailwind_cwd="$scratch/tailwind-cwd"
  mkdir -p "$tailwind_cwd"
  if [[ ! -x "$tailwind_bin" ]]; then
    problems+=("published styles.css: $tailwind_bin is missing, @source check did not run")
  elif ! (cd "$tailwind_cwd" && "$tailwind_bin" -i "$renderer_pkg/src/web/styles.css" -o "$compiled_css") >/dev/null 2>&1; then
    problems+=("published styles.css: tailwind failed to compile the installed stylesheet")
  else
    grep -qF '.min-h-screen' "$compiled_css" \
      || problems+=("published styles.css: class from the web layer (min-h-screen) missing after compile")
    grep -qF 'tr\>\:last-child\]\:pr-\[34px\]' "$compiled_css" \
      || problems+=("published styles.css: class that only exists in kumiko-renderer/dist is missing, @source does not reach the installed renderer dist")
  fi
fi

# dev-server ships bin/*.ts that reach the package's own dist through a self-reference, and renderDeployFiles finds templates/ relative to dist/; neither shows up in an import check or the typecheck.
dev_server="$consumer/node_modules/@cosmicdrift/kumiko-dev-server"
if [[ -d "$dev_server" ]]; then
  (cd "$consumer" && bun -e 'await import("@cosmicdrift/kumiko-dev-server/cli")') >/dev/null 2>&1 \
    || problems+=("dev-server: @cosmicdrift/kumiko-dev-server/cli does not import from the installed package")
  (cd "$consumer" && bun -e 'const { renderDeployFiles } = await import("@cosmicdrift/kumiko-dev-server"); if (renderDeployFiles({ appName: "smoke" }).files.length === 0) process.exit(1)') >/dev/null 2>&1 \
    || problems+=("dev-server: renderDeployFiles found no deploy templates in the installed package")
fi

# Consumer-shaped typecheck: no bun-types (only @types/node, as any Node consumer has), skipLibCheck off, so an ambient Bun/Temporal reference in any shipped .d.ts surfaces.
{
  for i in "${!names[@]}"; do
    while IFS= read -r key; do
      specifier="${names[$i]}"
      [[ "$key" = "." ]] || specifier="$specifier/${key#./}"
      echo "export * as m${i}_$(tr -c 'a-zA-Z0-9\n' '_' <<<"$key") from \"$specifier\";"
    done < <(jq -r '(.kumiko.metroOnlyExports // []) as $metroOnly | .exports | to_entries[] | select((.key | IN($metroOnly[]) | not) and (.value | type) == "object" and ((.value.types // "") | endswith(".d.ts"))) | .key' "$consumer/node_modules/${names[$i]}/package.json")
  done
} >"$consumer/typecheck-entry.ts"
echo "== consumer typecheck ($(wc -l <"$consumer/typecheck-entry.ts" | tr -d ' ') entry points)" >&2
cat >"$consumer/tsconfig.json" <<'JSON'
{
  "compilerOptions": {
    "strict": true,
    "module": "ESNext",
    "moduleResolution": "bundler",
    "target": "ES2023",
    "lib": ["ES2023", "DOM", "DOM.Iterable"],
    "jsx": "react-jsx",
    "skipLibCheck": false,
    "noEmit": true,
    "types": ["node"]
  },
  "files": ["typecheck-entry.ts"]
}
JSON
# skipLibCheck stays off so our .d.ts are really checked; third-party declaration errors (bun-types under the current tsc) are not ours to fix.
tsc_bin="$repo_root/node_modules/.bin/tsc"
typecheck_status=0
if [[ -x "$tsc_bin" ]]; then
  typecheck_output="$(cd "$consumer" && "$tsc_bin" -p tsconfig.json 2>&1)" || typecheck_status=$?
else
  typecheck_output=""
  problems+=("consumer-shaped tsc --noEmit: $tsc_bin is missing, typecheck did not run")
fi
# Only diagnostics located in third-party node_modules are ignored (unscoped and
# scoped alike, e.g. @types/*); every other error counts: entry file, config/option
# errors without a path, and @cosmicdrift .d.ts. kumiko-testing and kumiko-guards ship TS source (bun-types, .ts specifiers), so their own diagnostics are covered by the repo typecheck instead.
# Optional fourth argument: extended regex of diagnostics to drop as known exceptions.
report_own_type_errors() {
  local label="$1" status="$2" output="$3" ignore="${4:-}" diagnostics own_errors
  diagnostics="$(grep -E 'error TS[0-9]+' <<<"$output" || true)"
  own_errors="$({
    grep -v 'node_modules/' <<<"$diagnostics" || true
    grep -E 'node_modules/@cosmicdrift/[^(]*\([0-9]+,[0-9]+\): error TS' <<<"$diagnostics" | grep -vE '^[^(]*node_modules/@cosmicdrift/kumiko-(testing|guards)/[^(]*\([0-9]+,[0-9]+\): error TS' || true
  } | sed '/^$/d')"
  if [[ -n "$ignore" ]]; then
    own_errors="$(grep -vE "$ignore" <<<"$own_errors" || true)"
  fi
  if [[ -n "$own_errors" ]]; then
    sed -n "1,40p" <<<"$own_errors" | sed -E 's#^.*node_modules/##' >&2
    problems+=("$label: $(wc -l <<<"$own_errors" | tr -d ' ') errors outside third-party declarations")
  elif [[ "$status" -ne 0 ]] && ! grep -qE 'error TS[0-9]+' <<<"$output"; then
    sed -n "1,40p" <<<"$output" >&2
    problems+=("$label: exited $status without diagnostics, typecheck did not run")
  fi
}
report_own_type_errors "consumer-shaped tsc --noEmit" "$typecheck_status" "$typecheck_output"

# Lives inside the scratch consumer so resolution goes through node_modules,
# never through the workspace symlink (which Node would resolve to TS source).
cat >"$consumer/import-all.mjs" <<'JS'
import { readFileSync } from "node:fs";
const [name] = process.argv.slice(2);
const manifest = JSON.parse(readFileSync(`./node_modules/${name}/package.json`, "utf8"));
const bunOnly = new Set(manifest.kumiko?.bunOnlyExports ?? []);
const optionalPeers = manifest.kumiko?.optionalPeerExports ?? {};
const isBun = typeof Bun !== "undefined";
const isJsTarget = (target) => typeof target === "object" && String(target.default).endsWith(".js");
const metroOnly = new Set(manifest.kumiko?.metroOnlyExports ?? []);
const keys = Object.keys(manifest.exports).filter((key) => isJsTarget(manifest.exports[key]) && !metroOnly.has(key));
const failed = [];
let loaded = 0;
let bunOnlyFailedAsExpected = 0;
let optionalPeerFailedAsExpected = 0;
for (const key of keys) {
  const specifier = key === "." ? name : `${name}/${key.slice(2)}`;
  try {
    await import(specifier);
    loaded++;
    if (key in optionalPeers) failed.push(`${key}: optional peer ${optionalPeers[key]} is absent but the subpath loads`);
    if (!isBun && bunOnly.has(key)) failed.push(`${key}: listed in bunOnlyExports but loads under Node`);
  } catch (error) {
    const message = String(error?.message ?? error).split("\n")[0];
    if (key in optionalPeers) {
      if (message.startsWith(`${optionalPeers[key]} is not installed.`)) optionalPeerFailedAsExpected++;
      else failed.push(`${key}: expected "${optionalPeers[key]} is not installed." but got: ${message}`);
    } else if (!isBun && bunOnly.has(key)) bunOnlyFailedAsExpected++;
    else failed.push(`${key}: ${message}`);
  }
}
console.log(JSON.stringify({ total: keys.length, loaded, bunOnly: bunOnlyFailedAsExpected, optionalPeer: optionalPeerFailedAsExpected, failed }));
JS

report() {
  local runtime="$1" name="$2" result
  result="$(cd "$consumer" && "$runtime" import-all.mjs "$name")"
  failed_count="$(jq '.failed | length' <<<"$result")"
  if [[ "$failed_count" -gt 0 ]]; then
    jq -r '.failed[]' <<<"$result" >&2
    fail "$name: subpath imports failed under $runtime"
  fi
  echo "$result"
}

for name in "${names[@]}"; do
  node_result="$(report node "$name")"
  bun_result="$(report bun "$name")"
  echo "OK $name: node $(jq -r '"\(.loaded)/\(.total)"' <<<"$node_result") (bun-only $(jq -r .bunOnly <<<"$node_result"), optional-peer $(jq -r .optionalPeer <<<"$node_result")), bun $(jq -r '"\(.loaded)/\(.total)"' <<<"$bun_result") (optional-peer $(jq -r .optionalPeer <<<"$bun_result"))" >&2
done

# The React Native layer in the shape an app consumes it: its peers installed, no workspace in sight, bundled by Metro
# for both platforms and typechecked against React Native's own types with our declarations checked.
metro_consumer="$scratch/metro-consumer"
mkdir -p "$metro_consumer"
jq --argjson deps "$deps" '
  .devDependencies as $dev
  | $dev["react-native"] as $rn
  | [.peerDependenciesMeta | to_entries[] | select(.value.optional == true) | .key] as $native
  | {private: true,
     dependencies: (($native + ["@types/react"] | map({key: ., value: $dev[.]}) | from_entries)
       + {"@babel/plugin-transform-export-namespace-from": "^7.27.1", "@react-native/babel-preset": $rn, "@react-native/metro-config": $rn} + $deps),
     overrides: $deps}' packages/renderer/package.json >"$metro_consumer/package.json"
(cd "$metro_consumer" && bun install --ignore-scripts --omit peer >&2)
cat >"$metro_consumer/babel.config.js" <<'JS'
module.exports = { presets: ["module:@react-native/babel-preset"], plugins: ["@babel/plugin-transform-export-namespace-from", "react-native-worklets/plugin"] };
JS
cat >"$metro_consumer/metro.config.js" <<'JS'
module.exports = require("@react-native/metro-config").getDefaultConfig(__dirname);
JS
for platform in ios android; do
  entry="$metro_consumer/entry-$platform.tsx"
  printf 'import * as native from "@cosmicdrift/kumiko-renderer/native";\nimport * as binding from "@cosmicdrift/kumiko-renderer/native-%s";\nconsole.log(native, binding);\n' "$platform" >"$entry"
  bundle_log="$scratch/metro-$platform.log"
  if ! (cd "$metro_consumer" && node_modules/.bin/metro build "entry-$platform.tsx" --platform "$platform" --config metro.config.js --out "$scratch/bundle-$platform.js") >"$bundle_log" 2>&1; then
    grep -vE "^ +at " "$bundle_log" | head -n 25 >&2
    problems+=("metro consumer: the React Native layer does not bundle for $platform")
  fi
done
if [[ -x "$tsc_bin" ]]; then
  # Bun's SQL type reaches the native layer through the shared kumiko-types graph, in exactly these two declarations;
  # React Native apps resolve it via skipLibCheck. The exception is pinned to these files, so a new `from "bun"`
  # anywhere else in dist/native* still fails.
  metro_bun_refs='@cosmicdrift/kumiko-types/dist/db-connection\.d\.ts\([0-9]+,[0-9]+\): error TS2307: Cannot find module '"'bun'"'|@cosmicdrift/kumiko-framework/dist/db/connection\.d\.ts\([0-9]+,[0-9]+\): error TS2503: Cannot find namespace '"'Bun'"
  metro_status=0
  metro_types="$(cd "$metro_consumer" && "$tsc_bin" --noEmit --strict --module ESNext --moduleResolution bundler --jsx react-jsx --target ES2023 --lib ES2023 --types react-native entry-ios.tsx entry-android.tsx 2>&1)" || metro_status=$?
  report_own_type_errors "metro consumer: the React Native layer typecheck" "$metro_status" "$metro_types" "$metro_bun_refs"
fi

if [[ "${#problems[@]}" -gt 0 ]]; then
  printf 'x %s\n' "${problems[@]}" >&2
  exit 1
fi

echo "OK ${#names[@]} package(s) verified" >&2
