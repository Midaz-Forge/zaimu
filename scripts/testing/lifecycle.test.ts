import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// "restarts-broker" has a RabbitMQ server configured, which a test that restarts its broker must not use.
const brokerTest = "backend/src/shared/infra/broker/tests/RabbitMqBroker.integration.test.ts";
const root = resolve(import.meta.dir, "../..");
for (const scenario of ["missing-docker", "missing-image", "timeout", "interrupt", "restarts-broker"]) {
	test(`runner fails and cleans up: ${scenario}`, async () => {
		const temporary = await mkdtemp(join(tmpdir(), "zaimu-runner-regression-"));
		const log = join(temporary, "commands.log");
		const output = join(temporary, "output.log");
		let child: ReturnType<typeof Bun.spawn> | undefined;
		try {
			await Bun.write(
				join(temporary, "docker"),
				`#!/bin/sh
printf '%s\\n' "$*" >> "$FAKE_DOCKER_LOG"
[ "$FAKE_DOCKER_MODE" = missing-docker ] && exit 127
[ "$1 $2" = "image inspect" ] && [ "$FAKE_DOCKER_MODE" = missing-image ] && exit 1
case "$1" in
 context) printf '%s\\n' unix:///var/run/docker.sock ;;
 run) case "$FAKE_DOCKER_MODE $*" in "interrupt "*_rabbitmq*) exec sleep 30 ;; esac
      printf '%s\\n' fake-container ;;
 port) printf '%s\\n' 127.0.0.1:32501 ;;
 exec) exit 1 ;;
 rm) [ "$FAKE_DOCKER_MODE" = interrupt ] && sleep 0.5 ;;
esac
exit 0
`,
			);
			const chmod = Bun.spawn(["chmod", "+x", join(temporary, "docker")]);
			expect(await chmod.exited).toBe(0);
			const restartsBroker = scenario === "restarts-broker";
			const selection = restartsBroker
				? ["backend", "integration", `--file=${brokerTest}`]
				: ["sql", "integration"];
			child = Bun.spawn(["bun", "scripts/test-runner.ts", ...selection], {
				cwd: root,
				env: {
					...process.env,
					// The runner only runs outside CI when a test starts it on purpose.
					CI: "1",
					// Existing servers would replace the containers these scenarios are about.
					DATABASE_DEV_URL: "",
					FAKE_DOCKER_LOG: log,
					FAKE_DOCKER_MODE: scenario,
					PATH: `${temporary}:${process.env.PATH}`,
					POSTGRES_DEV_URL: "",
					RABBITMQ_DEV_URL: restartsBroker ? "amqp://user:secret@broker.example.com" : "",
					REDIS_DEV_URL: "",
					TEST_SERVICE_TIMEOUT_MS: scenario === "interrupt" ? "60000" : "1",
				},
				stderr: Bun.file(output),
				stdout: Bun.file(output),
				timeout: 40000,
			});
			if (scenario === "interrupt") {
				const deadline = Date.now() + 30000;
				while (Date.now() < deadline) {
					if (
						(await Bun.file(log).exists()) &&
						/^run .*_rabbitmq /m.test(await readFile(log, "utf8"))
					)
						break;
					await Bun.sleep(50);
				}
				expect(await readFile(log, "utf8")).toMatch(/^run .*_rabbitmq /m);
				child.kill("SIGTERM");
			}
			const code = await child.exited;
			const commands = await readFile(log, "utf8");
			expect(code).toBe(scenario === "interrupt" ? 130 : 1);
			if (["timeout", "interrupt", "restarts-broker"].includes(scenario))
				expect(commands.match(/^rm -f -v /gm)?.length).toBe(3);
			else expect(commands).not.toContain("run --pull");
		} finally {
			child?.kill();
			await rm(temporary, { force: true, recursive: true });
		}
	}, 45000);
}
