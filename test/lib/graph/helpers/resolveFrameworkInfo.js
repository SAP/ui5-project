import test from "ava";
import resolveFrameworkInfo from "../../../../lib/graph/helpers/resolveFrameworkInfo.js";

const ROOT = "application.a";

function makeProject({id, name, version, isFw = true}) {
	return {
		isFrameworkProject: () => isFw,
		getId: () => id,
		getName: () => name,
		getVersion: () => version,
	};
}

// Unless "edges" is given, the root depends on every entry of "projects"; "unreachable" entries have no incoming edge.
function makeGraph({
	frameworkName, frameworkVersion, rootIsFramework = false, rootId = "application.a.id",
	projects = [], unreachable = [], edges
}) {
	const root = {
		...makeProject({id: rootId, name: ROOT, version: "1.0.0", isFw: rootIsFramework}),
		getFrameworkName: () => frameworkName,
		getFrameworkVersion: () => frameworkVersion,
	};
	const all = new Map([[ROOT, root]]);
	for (const [id, name, version, isFw = true] of [...projects, ...unreachable]) {
		all.set(name, makeProject({id, name, version, isFw}));
	}
	const adjacency = edges ?? {[ROOT]: projects.map(([, name]) => name)};
	return {
		getRoot: () => root,
		getProject: (name) => all.get(name),
		getDependencies: (name) => adjacency[name] ?? [],
	};
}

function res(name, version, wsNames = []) {
	return {name, version, workspaceProjectNames: new Set(wsNames)};
}

// --- no framework configured --------------------------------------------------

test("no framework config and no graph evidence returns empty strings", (t) => {
	const graph = makeGraph({frameworkName: undefined, frameworkVersion: undefined});
	t.deepEqual(resolveFrameworkInfo(graph, null), {name: "", version: ""});
});

test("unknown framework name without graph evidence returns empty strings", (t) => {
	const graph = makeGraph({frameworkName: "UnknownFW", frameworkVersion: "1.0.0"});
	t.deepEqual(resolveFrameworkInfo(graph, null), {name: "", version: ""});
});

test("non-framework projects are ignored as graph evidence", (t) => {
	const graph = makeGraph({
		frameworkName: undefined,
		frameworkVersion: undefined,
		projects: [["@sapui5/my.lib", "my.lib", "1.0.0", false]]
	});
	t.deepEqual(resolveFrameworkInfo(graph, null), {name: "", version: ""});
});

// --- name fallback from graph evidence ----------------------------------------

test("unconfigured graph with @sapui5/ project: SAPUI5 without version", (t) => {
	const graph = makeGraph({
		frameworkName: undefined,
		frameworkVersion: undefined,
		projects: [["@sapui5/sap.ushell", "sap.ushell", "1.136.0"]]
	});
	t.deepEqual(resolveFrameworkInfo(graph, null), {name: "SAPUI5", version: ""});
});

test("unconfigured graph with @openui5/ project: OpenUI5 with core version", (t) => {
	const graph = makeGraph({
		frameworkName: undefined,
		frameworkVersion: undefined,
		projects: [["@openui5/sap.ui.core", "sap.ui.core", "1.136.0"]]
	});
	t.deepEqual(resolveFrameworkInfo(graph, null), {name: "OpenUI5", version: "1.136.0"});
});

test("unconfigured mixed @openui5/ + @sapui5/ graph: SAPUI5 without version", (t) => {
	const graph = makeGraph({
		frameworkName: undefined,
		frameworkVersion: undefined,
		projects: [
			["@openui5/sap.ui.core", "sap.ui.core", "1.136.0"],
			["@sapui5/sap.ushell", "sap.ushell", "1.136.0"]
		]
	});
	t.deepEqual(resolveFrameworkInfo(graph, null), {name: "SAPUI5", version: ""});
});

test("framework project as root counts as graph evidence", (t) => {
	const graph = makeGraph({
		frameworkName: undefined,
		frameworkVersion: undefined,
		rootIsFramework: true,
		rootId: "@openui5/sap.m"
	});
	t.deepEqual(resolveFrameworkInfo(graph, null), {name: "OpenUI5", version: ""});
});

// --- reachability -------------------------------------------------------------

test("unreachable framework project (e.g. unresolved optional dependency) is ignored", (t) => {
	const graph = makeGraph({
		frameworkName: undefined,
		frameworkVersion: undefined,
		unreachable: [["@sapui5/sap.ushell", "sap.ushell", "1.136.0"]]
	});
	t.deepEqual(resolveFrameworkInfo(graph, null), {name: "", version: ""});
});

test("transitively reachable framework projects are considered", (t) => {
	const graph = makeGraph({
		frameworkName: "OpenUI5",
		frameworkVersion: "1.136.0",
		projects: [
			["lib.a.id", "lib.a", "1.0.0", false],
			["@openui5/sap.ui.core", "sap.ui.core", "1.129.1"]
		],
		edges: {[ROOT]: ["lib.a"], "lib.a": ["sap.ui.core"]}
	});
	t.deepEqual(resolveFrameworkInfo(graph, res("OpenUI5", "1.136.0")), {name: "OpenUI5", version: "1.129.1"});
});

test("unreachable sap.ui.core does not provide the OpenUI5 version", (t) => {
	const graph = makeGraph({
		frameworkName: "OpenUI5",
		frameworkVersion: "1.136.0",
		unreachable: [["@openui5/sap.ui.core", "sap.ui.core", "1.129.1"]]
	});
	t.deepEqual(resolveFrameworkInfo(graph, res("OpenUI5", "1.136.0")), {name: "OpenUI5", version: "1.136.0"});
});

test("cyclic graph throws", (t) => {
	const graph = makeGraph({
		frameworkName: "OpenUI5",
		frameworkVersion: "1.136.0",
		projects: [
			["lib.a.id", "lib.a", "1.0.0", false],
			["lib.b.id", "lib.b", "1.0.0", false]
		],
		edges: {[ROOT]: ["lib.a"], "lib.a": ["lib.b"], "lib.b": ["lib.a"]}
	});
	t.throws(() => resolveFrameworkInfo(graph, null), {
		message: "Detected cyclic dependency chain: application.a -> *lib.a* -> lib.b -> *lib.a*"
	});
});

test("diamond dependency is not reported as cycle", (t) => {
	const graph = makeGraph({
		frameworkName: "OpenUI5",
		frameworkVersion: "1.136.0",
		projects: [
			["lib.a.id", "lib.a", "1.0.0", false],
			["lib.b.id", "lib.b", "1.0.0", false],
			["@openui5/sap.ui.core", "sap.ui.core", "1.129.1"]
		],
		edges: {[ROOT]: ["lib.a", "lib.b"], "lib.a": ["sap.ui.core"], "lib.b": ["sap.ui.core"]}
	});
	t.deepEqual(resolveFrameworkInfo(graph, null), {name: "OpenUI5", version: "1.129.1"});
});

// --- SAPUI5 -------------------------------------------------------------------

test("SAPUI5 with resolution, no workspace: returns resolved version", (t) => {
	const graph = makeGraph({
		frameworkName: "SAPUI5",
		frameworkVersion: "1.136.0",
		projects: [["@sapui5/sap.ushell", "sap.ushell", "1.136.0"]]
	});
	t.deepEqual(resolveFrameworkInfo(graph, res("SAPUI5", "1.136.0")), {name: "SAPUI5", version: "1.136.0"});
});

test("SAPUI5: resolution version overrides root framework version", (t) => {
	const graph = makeGraph({
		frameworkName: "SAPUI5",
		frameworkVersion: "1.120.0",
		projects: [["@sapui5/sap.ushell", "sap.ushell", "1.136.0"]]
	});
	t.deepEqual(resolveFrameworkInfo(graph, res("SAPUI5", "1.136.0")), {name: "SAPUI5", version: "1.136.0"});
});

test("SAPUI5 without resolution: falls back to root framework version", (t) => {
	const graph = makeGraph({
		frameworkName: "SAPUI5",
		frameworkVersion: "1.136.0",
		projects: [["@sapui5/sap.ushell", "sap.ushell", "1.136.0"]]
	});
	t.deepEqual(resolveFrameworkInfo(graph, null), {name: "SAPUI5", version: "1.136.0"});
});

test("configured SAPUI5 without version does not leak sap.ui.core version", (t) => {
	const graph = makeGraph({
		frameworkName: "SAPUI5",
		frameworkVersion: undefined,
		projects: [["@openui5/sap.ui.core", "sap.ui.core", "1.129.1"]]
	});
	t.deepEqual(resolveFrameworkInfo(graph, res("SAPUI5", undefined)), {name: "SAPUI5", version: ""});
});

test("SAPUI5 with a consumed workspace project: version is empty", (t) => {
	const graph = makeGraph({
		frameworkName: "SAPUI5",
		frameworkVersion: "1.136.0",
		projects: [["@openui5/sap.ui.core", "sap.ui.core", "1.136.0"]]
	});
	t.deepEqual(
		resolveFrameworkInfo(graph, res("SAPUI5", "1.136.0", ["sap.ui.core"])),
		{name: "SAPUI5", version: ""}
	);
});

test("SAPUI5 with workspace offering only unreachable projects: version is kept", (t) => {
	const graph = makeGraph({
		frameworkName: "SAPUI5",
		frameworkVersion: "1.136.0",
		projects: [["@sapui5/sap.ushell", "sap.ushell", "1.136.0"]],
		unreachable: [["@openui5/sap.ui.layout", "sap.ui.layout", "1.136.0"]]
	});
	t.deepEqual(
		resolveFrameworkInfo(graph, res("SAPUI5", "1.136.0", ["sap.ui.layout"])),
		{name: "SAPUI5", version: "1.136.0"}
	);
});

// --- OpenUI5 ------------------------------------------------------------------

test("OpenUI5 with sap.ui.core in graph: uses core version over configured version", (t) => {
	const graph = makeGraph({
		frameworkName: "OpenUI5",
		frameworkVersion: "1.136.0",
		projects: [
			["@openui5/sap.ui.core", "sap.ui.core", "1.129.1"],
			["@openui5/sap.m", "sap.m", "1.136.0"]
		]
	});
	t.deepEqual(resolveFrameworkInfo(graph, res("OpenUI5", "1.136.0")), {name: "OpenUI5", version: "1.129.1"});
});

test("configured OpenUI5 in mixed graph stays OpenUI5 with core version", (t) => {
	const graph = makeGraph({
		frameworkName: "OpenUI5",
		frameworkVersion: "1.136.0",
		projects: [
			["@openui5/sap.ui.core", "sap.ui.core", "1.129.1"],
			["@sapui5/sap.ushell", "sap.ushell", "1.136.0"]
		]
	});
	t.deepEqual(resolveFrameworkInfo(graph, res("OpenUI5", "1.136.0")), {name: "OpenUI5", version: "1.129.1"});
});

test("OpenUI5 without sap.ui.core in graph: falls back to configured version", (t) => {
	const graph = makeGraph({
		frameworkName: "OpenUI5",
		frameworkVersion: "1.136.0",
		projects: [["@openui5/sap.m", "sap.m", "1.136.0"]]
	});
	t.deepEqual(resolveFrameworkInfo(graph, res("OpenUI5", "1.136.0")), {name: "OpenUI5", version: "1.136.0"});
});

test("OpenUI5 without sap.ui.core and no configured version: empty version", (t) => {
	const graph = makeGraph({frameworkName: "OpenUI5", frameworkVersion: undefined});
	t.deepEqual(resolveFrameworkInfo(graph, res("OpenUI5", undefined)), {name: "OpenUI5", version: ""});
});

test("OpenUI5: resolution version overrides root config version as fallback", (t) => {
	const graph = makeGraph({frameworkName: "OpenUI5", frameworkVersion: "1.100.0"});
	t.deepEqual(resolveFrameworkInfo(graph, res("OpenUI5", "1.120.0")), {name: "OpenUI5", version: "1.120.0"});
});

// --- root handling ------------------------------------------------------------

test("missing root project throws", (t) => {
	const graph = {
		getRoot: () => {
			throw new Error("Unable to find root project with name application.a in project graph");
		}
	};
	t.throws(() => resolveFrameworkInfo(graph, null), {
		message: "Unable to find root project with name application.a in project graph"
	});
});
