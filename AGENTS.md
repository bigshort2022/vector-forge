# Vector Forge

- Never start Vector Forge unless the user asks for it in the current conversation. This covers `node forge.mjs studio`, `node forge.mjs generate`, and any service that runs them. Resuming a session, or finding it stopped, is not a request.
- Never add anything that starts it automatically: no LaunchAgent, login item, cron job, shell startup line, git hook, or service with a restart policy.
- When the user does ask, stop it once the task is done. It shares the GPU with omp's local Qwen4 model and slows it down.
- The oMLX server (`scripts/omlx.sh start`) also serves omp, so this rule does not cover it.
