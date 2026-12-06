import { defineConfig, loadEnv } from "vite";
import { browserAgentPlugin } from "./server/browser-agent/vite-plugin.ts";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), ["BROWSER_AGENT_", "EGO_BROWSER_"]);
  return {
    server: {
      // 既定の CORS は localhost 系の別オリジンにも応答するので切る(/api/* はさらに Origin を検査する)
      cors: false,
    },
    preview: { cors: false },
    plugins: [
      // 例: BROWSER_AGENT_MODEL=anthropic/claude-haiku-5-5(Pi でログイン済みのモデルから選ぶ)
      browserAgentPlugin({ model: env.BROWSER_AGENT_MODEL, egoBin: env.EGO_BROWSER_BIN }),
    ],
  };
});
