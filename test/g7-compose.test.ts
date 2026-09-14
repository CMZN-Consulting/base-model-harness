import { describe, expect, test } from "bun:test";

type Service = {
  readonly image?: string;
  readonly build?: unknown;
  readonly profiles?: readonly string[];
  readonly networks?: readonly string[];
  readonly ports?: unknown;
  readonly network_mode?: string;
  readonly read_only?: boolean;
  readonly cap_drop?: readonly string[];
  readonly security_opt?: readonly string[];
  readonly volumes?: readonly (
    | string
    | {
        readonly type: string;
        readonly source: string;
        readonly target: string;
        readonly read_only?: boolean;
      }
  )[];
  readonly env_file?: unknown;
  readonly secrets?: unknown;
  readonly user?: string;
  readonly depends_on?: unknown;
};

const compose = Bun.YAML.parse(
  await Bun.file(new URL("../compose.yaml", import.meta.url)).text(),
) as {
  readonly services: Readonly<Record<string, Service>>;
  readonly networks: Readonly<Record<string, { readonly internal?: boolean }>>;
};

describe("I8 — G7 isolation as a property of the sanctioned runtime", () => {
  test("every service sits only on the internal network, publishes no port and has no host network", () => {
    expect(compose.networks["isolated"]?.internal).toBe(true);
    for (const [name, service] of Object.entries(compose.services)) {
      expect({ name, networks: service.networks }).toEqual({ name, networks: ["isolated"] });
      expect({ name, ports: service.ports, mode: service.network_mode }).toEqual({
        name,
        ports: undefined,
        mode: undefined,
      });
      expect({ name, env_file: service.env_file, secrets: service.secrets }).toEqual({
        name,
        env_file: undefined,
        secrets: undefined,
      });
    }
  });

  test("every service has a read-only root, drops every capability and forbids privilege escalation", () => {
    for (const [name, service] of Object.entries(compose.services)) {
      expect({ name, read_only: service.read_only }).toEqual({ name, read_only: true });
      expect({ name, cap_drop: service.cap_drop }).toEqual({ name, cap_drop: ["ALL"] });
      expect({ name, security_opt: service.security_opt }).toEqual({
        name,
        security_opt: ["no-new-privileges:true"],
      });
    }
  });

  test("the harness mounts only its record volume; the sampler mounts exactly one file, read-only, named at run time", () => {
    expect(compose.services["harness"]?.volumes).toEqual(["record:/app/data"]);
    const sampler = compose.services["sampler"];
    expect(sampler?.profiles).toEqual(["model"]);
    expect(sampler?.image).toMatch(/@sha256:[0-9a-f]{64}$/);
    expect(sampler?.volumes).toHaveLength(1);
    const [mount] = sampler?.volumes ?? [];
    expect(mount).toMatchObject({ type: "bind", target: "/models/model.gguf", read_only: true });
    expect(typeof mount === "object" && mount.source).toBe(
      "${EMP5_MODEL_FILE:?EMP5_MODEL_FILE must name the GGUF file}",
    );
    expect(compose.services["harness"]?.depends_on).toBeUndefined();
  });
});
