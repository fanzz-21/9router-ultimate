import { describe, it, expect } from "vitest";
import fs from "node:fs";
import {
  buildProviderLabelIndex,
  describeComboModel,
  formatComboModel,
} from "@/shared/utils/comboModelLabel.js";
import { resolveProviderName } from "@/shared/utils/providerDisplay.js";

const NODE_ID = "openai-compatible-chat-xingchi01";
const ANTHROPIC_ID = "anthropic-compatible-chat-claude02";

const providerNodes = [
  { id: NODE_ID, type: "openai-compatible", name: "xingchiapi", prefix: "xc" },
  { id: ANTHROPIC_ID, type: "anthropic-compatible", name: "claudeproxy", prefix: "cpx" },
];
const builtIns = {
  kiro: { id: "kiro", alias: "kr", name: "Kiro" },
  openai: { id: "openai", alias: "openai", name: "OpenAI" },
  claude: { id: "claude", alias: "cc", aliases: ["claude-code"], name: "Claude Code" },
};
const index = buildProviderLabelIndex({ providerNodes, builtIns });

describe("describeComboModel", () => {
  it("labels a node-prefix value with the node name", () => {
    expect(describeComboModel("xc/gpt-4o", index)).toMatchObject({
      modelName: "gpt-4o",
      providerLabel: "xingchiapi",
      providerKind: "node",
    });
  });

  it("labels a raw node id value with the node name, not the id", () => {
    const d = describeComboModel(`${NODE_ID}/gpt-4o`, index);
    expect(d.modelName).toBe("gpt-4o");
    expect(d.providerLabel).toBe("xingchiapi");
    expect(d.providerLabel).not.toContain("openai-compatible");
    expect(describeComboModel(`${ANTHROPIC_ID}/claude-3-haiku`, index).providerLabel).toBe("claudeproxy");
  });

  it("matches a node prefix exactly, like the router does", () => {
    expect(describeComboModel("cpx/m", index).providerLabel).toBe("claudeproxy");
    expect(describeComboModel("XC/gpt-4o", index).providerLabel).toBe("");
    expect(describeComboModel("Cpx/m", index).providerLabel).toBe("");
  });

  it("matches a built-in alias exactly, like the router (KR/m does not route to Kiro)", () => {
    expect(describeComboModel("KR/m", index)).toMatchObject({ providerLabel: "", providerKind: "none" });
    expect(describeComboModel("Kiro/m", index).providerLabel).toBe("");
    expect(describeComboModel("kr/m", index).providerLabel).toBe("Kiro");
    expect(describeComboModel("kiro/m", index).providerLabel).toBe("Kiro");
  });

  it("lets a built-in id or alias win over a node that reuses it, as routing does", () => {
    const idx = buildProviderLabelIndex({
      providerNodes: [{ id: "openai-compatible-chat-clash", name: "my kiro", prefix: "kr" }],
      builtIns,
    });
    expect(describeComboModel("kr/m", idx)).toMatchObject({ providerLabel: "Kiro", providerKind: "builtin" });
    // the raw node id is never reserved, so it still names the node
    expect(describeComboModel("openai-compatible-chat-clash/m", idx).providerLabel).toBe("my kiro");
  });

  it("labels a duplicated prefix with the first node, like the router's find()", () => {
    const idx = buildProviderLabelIndex({
      providerNodes: [
        { id: "openai-compatible-chat-a", name: "first", prefix: "dup" },
        { id: "openai-compatible-chat-b", name: "second", prefix: "dup" },
      ],
    });
    expect(describeComboModel("dup/m", idx).providerLabel).toBe("first");
  });

  it("labels built-in provider aliases and ids with the registry name", () => {
    expect(describeComboModel("kr/claude-sonnet-4.5", index)).toMatchObject({
      modelName: "claude-sonnet-4.5",
      providerLabel: "Kiro",
      providerKind: "builtin",
    });
    expect(describeComboModel("kiro/x", index).providerLabel).toBe("Kiro");
    expect(describeComboModel("claude-code/x", index).providerLabel).toBe("Claude Code");
  });

  it("keeps everything after the first slash as the model name", () => {
    expect(describeComboModel("xc/org/some-model", index)).toMatchObject({
      modelName: "org/some-model",
      providerLabel: "xingchiapi",
    });
  });

  it("leaves unknown providers and combo names unchanged", () => {
    expect(describeComboModel("orphan-node-9/foo", index)).toMatchObject({
      modelName: "orphan-node-9/foo",
      providerLabel: "",
      providerKind: "none",
    });
    expect(describeComboModel("mixed-combo", index)).toMatchObject({
      modelName: "mixed-combo",
      providerLabel: "",
      providerKind: "none",
    });
    expect(describeComboModel("", index).modelName).toBe("");
    expect(describeComboModel("xc/", index).modelName).toBe("xc/");
    expect(describeComboModel("/gpt", index).modelName).toBe("/gpt");
    expect(describeComboModel(undefined, index).modelName).toBe("");
  });

  it("falls back to the family label only for an orphan compat node id", () => {
    const d = describeComboModel("openai-compatible-chat-deadbeef/gpt-4o", index);
    expect(d.providerLabel).toBe("OpenAI Compatible");
    expect(d.providerKind).toBe("orphan");
    expect(d.modelName).toBe("gpt-4o");
  });

  it("never uses the OpenAI Compatible text while the node has a name", () => {
    for (const value of ["xc/m", `${NODE_ID}/m`]) {
      expect(describeComboModel(value, index).providerLabel).not.toMatch(/Compatible/);
    }
  });

  it("uses the node name even when an account with another name exists", () => {
    // Connections are not an input at all: the index is built from nodes only.
    const withAccounts = buildProviderLabelIndex({
      providerNodes,
      builtIns,
      connections: [{ provider: NODE_ID, name: "acc-work-1" }],
    });
    expect(describeComboModel("xc/gpt-4o", withAccounts).providerLabel).toBe("xingchiapi");
    expect(JSON.stringify([...withAccounts.nodeById.values()])).not.toContain("acc-work-1");
  });

  it("falls back to the family label, then the prefix, for a node saved without a name", () => {
    const idx = buildProviderLabelIndex({
      providerNodes: [{ id: "openai-compatible-chat-n1", prefix: "nn", name: "  " }, { id: "custom-x", prefix: "cx" }],
    });
    expect(describeComboModel("nn/m", idx).providerLabel).toBe("OpenAI Compatible");
    expect(describeComboModel("cx/m", idx).providerLabel).toBe("cx");
  });

  it("works with an empty or missing index", () => {
    expect(describeComboModel("xc/gpt-4o", buildProviderLabelIndex()).modelName).toBe("xc/gpt-4o");
    expect(describeComboModel("xc/gpt-4o", undefined).providerLabel).toBe("");
    expect(buildProviderLabelIndex({ providerNodes: null, builtIns: null }).nodeById.size).toBe(0);
  });

  it("does not change the stored string", () => {
    expect(describeComboModel("XC/gpt-4o", index).raw).toBe("XC/gpt-4o");
  });
});

describe("formatComboModel", () => {
  it("joins model and provider name", () => {
    expect(formatComboModel("xc/gpt-4o", index)).toBe("gpt-4o · xingchiapi");
    expect(formatComboModel("some-combo", index)).toBe("some-combo");
  });
});

describe("resolveProviderName", () => {
  it("never returns the account name for a compatible provider", () => {
    const connection = { name: "acc-work-1" };
    expect(resolveProviderName(NODE_ID, { connection })).toBe("OpenAI Compatible");
    expect(resolveProviderName(NODE_ID, { connection, node: { name: "xingchiapi" } })).toBe("xingchiapi");
  });

  it("prefers the node name over the registry name", () => {
    expect(resolveProviderName(NODE_ID, { node: { name: "xingchiapi" }, registry: { name: "Other" } })).toBe("xingchiapi");
    expect(resolveProviderName("kiro", { registry: { name: "Kiro" } })).toBe("Kiro");
    expect(resolveProviderName("deepseek")).toBe("");
  });
});

describe("combos page wiring", () => {
  const page = fs.readFileSync("../src/app/(dashboard)/dashboard/combos/page.js", "utf8");
  const picker = fs.readFileSync("../src/shared/components/ModelSelectModal.js", "utf8");

  it("fetches provider nodes and labels card chips, rows, judge and pool rows", () => {
    expect(page).toContain('fetch("/api/provider-nodes")');
    expect(page).toContain("<ModelLabel value={model}");
    expect(page).toContain("formatComboModel(judge, providerIndex)");
  });

  it("does not pass a connection to resolveProviderName in the picker", () => {
    expect(picker).not.toMatch(/resolveProviderName\([^)]*connection/);
  });
});
