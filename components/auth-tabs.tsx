import Link from "next/link";

/** Customer auth switch. Keeps the sanitized `next` destination when moving between the two pages. */
export function authTabHref(path: "/login" | "/register", nextPath: string) {
  return nextPath && nextPath !== "/account" ? `${path}?next=${encodeURIComponent(nextPath)}` : path;
}

export function AuthTabs({ active, nextPath }: { active: "login" | "register"; nextPath: string }) {
  const tab = (key: "login" | "register", path: "/login" | "/register", label: string) => {
    const current = active === key;
    return <Link
      href={authTabHref(path, nextPath)}
      aria-current={current ? "page" : undefined}
      className={`grid min-h-11 place-items-center rounded-full px-4 text-center transition-colors motion-reduce:transition-none ${current ? "bg-white text-fg ring-1 ring-line" : "text-fg-secondary hover:text-fg"}`}
    >{label}</Link>;
  };
  return <nav aria-label="Daxil ol və ya qeydiyyatdan keç" className="mt-5 grid grid-cols-2 gap-1 rounded-full bg-surface-sunken p-1 text-sm font-semibold">
    {tab("login", "/login", "Daxil ol")}
    {tab("register", "/register", "Qeydiyyat")}
  </nav>;
}
