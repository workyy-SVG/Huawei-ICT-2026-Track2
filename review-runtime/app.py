import asyncio
import json
from agentarts.sdk import AgentArtsRuntimeApp, require_api_key
from qwen_iam import check_qwen

app = AgentArtsRuntimeApp()


@require_api_key(provider_name="sentinel-review-proxy-key", ignore_ssl_verification=False)
async def review(payload, api_key=None):
    if not api_key:
        raise ValueError()
    worker = await asyncio.create_subprocess_exec(
        "node", "review-runtime/worker.mjs",
        stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.DEVNULL, env={"PATH": "/usr/local/bin:/usr/bin:/bin"})
    try:
        raw, _ = await asyncio.wait_for(worker.communicate(
            json.dumps([payload, api_key]).encode()), timeout=150)
        if worker.returncode:
            raise ValueError()
        return json.loads(raw)
    finally:
        if worker.returncode is None:
            worker.kill()
            await worker.wait()


@app.entrypoint
async def invoke(payload: dict) -> dict:
    try:
        if len(json.dumps(payload)) > 1024:
            raise ValueError()
        if payload == {"mode": "qwen-iam-check"}:
            return await asyncio.to_thread(check_qwen)
        return await review(payload)
    except Exception:
        return {"error": "review_unavailable"}


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=8080)
