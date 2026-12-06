import { defineConfig, loadEnv } from "vite";
import { createNotificationLogger } from "./server/browser-agent/logger.ts";
import { browserAgentPlugin } from "./server/browser-agent/vite-plugin.ts";
import { piUpdatePlugin } from "./server/pi-update/vite-plugin.ts";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), ["BROWSER_AGENT_", "EGO_BROWSER_", "PI_BIN"]);
  return {
    server: {
      // 既定の CORS は localhost 系の別オリジンにも応答するので切る(/api/* はさらに Origin を検査する)
      cors: false,
    },
    preview: { cors: false },
    plugins: [
      // 例: BROWSER_AGENT_MODEL=anthropic/claude-haiku-5-5(Pi でログイン済みのモデルから選ぶ)
      browserAgentPlugin({ model: env.BROWSER_AGENT_MODEL, egoBin: env.EGO_BROWSER_BIN }),
      // 画面のボタンから `pi update` を走らせる。PI_BIN は pi コマンドの場所(PATH にない場合)
      piUpdatePlugin({ piBin: env.PI_BIN, logger: createNotificationLogger() }),
    ],
  };
});
