// AUTH_PINS (Convex env var) format, one entry per person:
// [{"id":"admin","name":"Owner","role":"admin","pin":"123456"},
//  {"id":"ali","name":"Ali","role":"operator","outlet":"A","pin":"234567"}]

export type PinUser = {
  id: string;
  name: string;
  role: "admin" | "operator";
  outlet?: string;
  pin: string;
};

export function loadPinUsers(raw = process.env.AUTH_PINS): PinUser[] {
  if (!raw) throw new Error("AUTH_PINS is not configured on the Convex deployment.");
  let list: unknown;
  try {
    list = JSON.parse(raw);
  } catch {
    throw new Error("AUTH_PINS is not valid JSON.");
  }
  if (!Array.isArray(list) || list.length === 0) throw new Error("AUTH_PINS must be a non-empty array.");

  const pins = new Set<string>();
  const ids = new Set<string>();
  return list.map((e: Partial<PinUser>, i) => {
    const where = `AUTH_PINS[${i}]`;
    if (typeof e.id !== "string" || !e.id) throw new Error(`${where}: id is required.`);
    if (typeof e.name !== "string" || !e.name) throw new Error(`${where}: name is required.`);
    if (e.role !== "admin" && e.role !== "operator") throw new Error(`${where}: role must be admin or operator.`);
    if (typeof e.pin !== "string" || !/^\d{6}$/.test(e.pin)) throw new Error(`${where}: pin must be exactly 6 digits.`);
    if (e.role === "operator" && (typeof e.outlet !== "string" || !e.outlet)) throw new Error(`${where}: operator needs an outlet code.`);
    if (ids.has(e.id)) throw new Error(`${where}: duplicate id.`);
    if (pins.has(e.pin)) throw new Error(`${where}: duplicate pin.`);
    ids.add(e.id);
    pins.add(e.pin);
    return { id: e.id, name: e.name, role: e.role, outlet: e.role === "operator" ? e.outlet : undefined, pin: e.pin };
  });
}

/** Like loadPinUsers but returns null on missing/invalid config (fail closed). */
export function tryLoadPinUsers(): PinUser[] | null {
  try {
    return loadPinUsers();
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    return null;
  }
}

/** Compares against every entry in constant time per entry. */
export function findByPin(users: PinUser[], pin: string): PinUser | null {
  let found: PinUser | null = null;
  for (const u of users) {
    let diff = u.pin.length ^ pin.length;
    for (let i = 0; i < u.pin.length; i++) diff |= u.pin.charCodeAt(i) ^ (pin.charCodeAt(i) || 0);
    if (diff === 0) found = u;
  }
  return found;
}
