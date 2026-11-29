/**
 * Run a fake Moodle you can click through:
 *
 *   MOODLE_ENABLED=1 MOODLE_ALLOW_INSECURE=1 npm run dev          # the app
 *   npx tsx scripts/lti-sim-platform.ts --register                # this, in another terminal
 *
 * then open http://localhost:4010 and "open" an activity as an instructor or a
 * learner. `--register` adds the simulator to the app's list of trusted platforms
 * (the same thing the Administration page does), so there is nothing to type.
 *
 * Environment: TOOL_URL (default http://localhost:3000), SIM_PORT (default 4010).
 */
import { PrismaClient } from "@prisma/client";
import { DEFAULT_ROLE_MAP } from "@/lib/lms/roles";
import { startSimPlatform } from "./lti-sim/platform";

async function main() {
  const toolUrl = process.env.TOOL_URL ?? "http://localhost:3000";
  const port = Number(process.env.SIM_PORT ?? 4010);
  const sim = await startSimPlatform({ port, toolUrl });

  if (process.argv.includes("--register")) {
    const prisma = new PrismaClient();
    await prisma.lmsPlatform.upsert({
      where: { issuer_clientId: { issuer: sim.issuer, clientId: sim.clientId } },
      create: {
        name: "Simulated Moodle",
        issuer: sim.issuer,
        clientId: sim.clientId,
        deploymentId: sim.deploymentId,
        authUrl: sim.urls.auth,
        tokenUrl: sim.urls.token,
        jwksUrl: sim.urls.jwks,
        roleMap: DEFAULT_ROLE_MAP,
      },
      update: {
        deploymentId: sim.deploymentId,
        authUrl: sim.urls.auth,
        tokenUrl: sim.urls.token,
        jwksUrl: sim.urls.jwks,
        enabled: true,
      },
    });
    await prisma.$disconnect();
    console.log("Registered the simulator as a trusted platform.");
  }

  console.log(`
Simulated Moodle is running at ${sim.issuer}
  Issuer:         ${sim.issuer}
  Client ID:      ${sim.clientId}
  Deployment ID:  ${sim.deploymentId}
  Auth URL:       ${sim.urls.auth}
  Token URL:      ${sim.urls.token}
  Key set URL:    ${sim.urls.jwks}
Tool (app) at:    ${toolUrl}

Open ${sim.issuer} to launch. Add ?module=<module id> to place a shared module.
Ctrl+C to stop.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
