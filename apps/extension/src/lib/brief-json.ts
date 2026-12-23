/** Thrown to leave the object once there is enough text. */
const FULL = Symbol("full");

/**
 * The first `max` characters of `JSON.stringify(value)`, without going through the rest: pages
 * log whole application states. Throws where JSON.stringify would, if it gets that far. Elements
 * become "[object HTMLButtonElement]": frameworks hang their internals on them.
 */
export function briefJson(value: unknown, max: number): string {
  let out = "";
  const add = (text: string) => {
    out += text;
    if (out.length >= max) throw FULL;
  };
  /** The objects being written, to notice one that contains itself. */
  const inside: object[] = [];

  /** Returns false for what JSON has no words for: undefined, functions and symbols. */
  const write = (holder: unknown, key: string, before: string): boolean => {
    let v = (holder as Record<string, unknown>)[key];
    if ((typeof v === "object" && v !== null) || typeof v === "bigint") {
      const { toJSON } = v as { toJSON?: unknown };
      if (typeof toJSON === "function") v = toJSON.call(v, key) as unknown;
    }
    if (typeof v === "string") {
      add(before + JSON.stringify(v.slice(0, max)));
      return true;
    }
    if (typeof v !== "object" || v === null) {
      const text = JSON.stringify(v) as string | undefined;
      if (text === undefined) return false;
      add(before + text);
      return true;
    }
    if (v instanceof Number || v instanceof String || v instanceof Boolean) {
      add(before + JSON.stringify(v));
      return true;
    }
    if (v instanceof Node) {
      add(before + JSON.stringify(String(v)));
      return true;
    }
    if (inside.includes(v)) throw new TypeError("Converting circular structure to JSON");
    inside.push(v);
    if (Array.isArray(v)) {
      add(`${before}[`);
      for (let i = 0; i < v.length; i++) {
        const comma = i ? "," : "";
        if (!write(v, String(i), comma)) add(`${comma}null`);
      }
      add("]");
    } else {
      add(`${before}{`);
      let comma = "";
      const keys =
        ArrayBuffer.isView(v) && !(v instanceof DataView)
          ? Array.from({ length: Math.min((v as Uint8Array).length, max) }, (_, i) => String(i))
          : Object.keys(v);
      for (const k of keys) {
        if (write(v, k, `${comma}${JSON.stringify(k)}:`)) comma = ",";
      }
      add("}");
    }
    inside.pop();
    return true;
  };

  try {
    write({ "": value }, "", "");
  } catch (e) {
    if (e !== FULL) throw e;
  }
  return out.slice(0, max);
}
