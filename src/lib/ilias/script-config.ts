import { parse } from "acorn";
import { simple } from "acorn-walk";

/** Read literal config properties without evaluating upstream JavaScript.
 * Comments, quoted code examples and dynamic expressions are not configuration. */
export function scriptStringProperties(script: string, property: string) {
  const values: string[] = [];
  try {
    const ast = parse(script, { ecmaVersion: "latest", sourceType: "script" });
    simple(ast, {
      Property(node) {
        const key =
          node.key.type === "Identifier"
            ? node.key.name
            : node.key.type === "Literal"
              ? node.key.value
              : undefined;
        if (
          !node.computed &&
          node.kind === "init" &&
          key === property &&
          node.value.type === "Literal" &&
          typeof node.value.value === "string"
        )
          values.push(node.value.value);
      },
    });
  } catch {
    // Unsupported/incomplete scripts need the original interface; never eval.
  }
  return values;
}

function literalValue(node: { type: string }): unknown {
  if (node.type === "Literal") {
    const value = (node as unknown as { value: unknown }).value;
    return typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean" ||
      value === null
      ? value
      : undefined;
  }
  if (node.type === "UnaryExpression") {
    const unary = node as unknown as {
      operator: string;
      argument: { type: string; value?: unknown };
    };
    return unary.operator === "-" &&
      unary.argument.type === "Literal" &&
      typeof unary.argument.value === "number"
      ? -unary.argument.value
      : undefined;
  }
  if (node.type === "ArrayExpression") {
    const values: unknown[] = [];
    for (const element of (node as unknown as { elements: { type: string }[] })
      .elements) {
      const value = element ? literalValue(element) : undefined;
      if (value === undefined) return undefined;
      values.push(value);
    }
    return values;
  }
  if (node.type === "ObjectExpression") {
    const record: Record<string, unknown> = {};
    for (const property of (
      node as unknown as {
        properties: {
          type: string;
          computed: boolean;
          kind: string;
          key: { type: string; name?: string; value?: unknown };
          value: { type: string };
        }[];
      }
    ).properties) {
      if (
        property.type !== "Property" ||
        property.computed ||
        property.kind !== "init"
      )
        return undefined;
      const key =
        property.key.type === "Identifier"
          ? property.key.name
          : property.key.type === "Literal"
            ? property.key.value
            : undefined;
      if (typeof key !== "string") return undefined;
      const value = literalValue(property.value);
      if (value === undefined) return undefined;
      record[key] = value;
    }
    return record;
  }
  return undefined;
}
function memberPath(
  node: { type: string },
): string[] | undefined {
  if (node.type === "Identifier")
    return [(node as unknown as { name: string }).name];
  const memberNode = node as unknown as {
    computed?: boolean;
    object?: { type: string };
    property?: { type: string; name?: string; value?: unknown };
  };
  if (node.type === "MemberExpression" && !memberNode.computed) {
    const member = memberNode as {
      object: { type: string };
      property: { type: string; name?: string; value?: unknown };
    };
    const object = memberPath(member.object);
    if (!object) return undefined;
    const name =
      member.property.type === "Identifier"
        ? member.property.name
        : member.property.type === "Literal"
          ? member.property.value
          : undefined;
    return typeof name === "string" ? [...object, name] : undefined;
  }
  return undefined;
}
/**
 * Literal argument lists of calls like il.UI.Input.File.init(...), without
 * evaluating upstream JavaScript. Calls with any non-literal argument are
 * skipped entirely, so a dynamic configuration can never be half-trusted.
 */
export function literalCallArguments(
  script: string,
  path: string[],
): unknown[][] {
  const calls: unknown[][] = [];
  try {
    const ast = parse(script, { ecmaVersion: "latest", sourceType: "script" });
    simple(ast, {
      CallExpression(node) {
        const callee = memberPath(node.callee as { type: string });
        if (!callee || callee.join(".") !== path.join(".")) return;
        const args: unknown[] = [];
        for (const argument of node.arguments) {
          if (argument.type === "SpreadElement") return;
          const value = literalValue(argument as { type: string });
          if (value === undefined) return;
          args.push(value);
        }
        calls.push(args);
      },
    });
  } catch {
    return [];
  }
  return calls;
}
