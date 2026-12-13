import uuid
import asyncio
import json
from agentarts.sdk import AgentArtsRuntimeApp, require_api_key
from qwen_iam import MODEL, check_qwen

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


def validate_collaboration(payload):
    models = payload["models"]
    e = payload["evidence"]
    if (set(payload) != {"mode", "models", "evidence"} or payload["mode"] != "collaborate"
            or not isinstance(models, list) or not 2 <= len(models) <= 3
            or len(set(models)) != len(models) or MODEL not in models
            or not set(models) <= {MODEL, "deepseek-v4.1-flash-1017", "glm-5.3", "glm-5.4", "glm-5.2",
                                   "openpangu-2.1-pro", "openpangu-2.0-pro", "openpangu-2.0-flash"}
            or set(e) != {"effectiveSeverity", "ignored", "probeExit", "evidenceConflict", "firstRecheckFailed"}
            or any(type(e[k]) is not bool for k in ("ignored", "evidenceConflict", "firstRecheckFailed"))
            or type(e["probeExit"]) is not int or not 0 <= e["probeExit"] <= 255
            or (e["effectiveSeverity"] is not None and
                (type(e["effectiveSeverity"]) is not int or e["effectiveSeverity"] not in (0, 1, 2)))):
        raise ValueError()
    return models, e


async def collaborate(payload, initial=None):
    models, e = validate_collaboration(payload)
    peers = [m for m in models if m != MODEL and (initial is None or m != initial["model"])]
    selection = dict(mode="single", model=peers[0]) if len(peers) == 1 else dict(mode="collaborate", models=peers)
    other, qwen = await asyncio.gather(
        review(dict(**selection, evidence=e)), asyncio.to_thread(check_qwen, e), return_exceptions=True)
    by_model = {j["model"]: j for j in other["judgments"]} if isinstance(other, dict) else {}
    if initial is not None:
        by_model[initial["model"]] = initial
    if isinstance(qwen, dict) and qwen.get("status") in ("ok", "invalid-opinion"):
        by_model[MODEL] = qwen
    rows = [by_model.get(m, {"model": m, "status": "unavailable"}) for m in models]
    votes = [j["verdict"] for j in rows if j.get("status") == "ok" and j.get("verdict") not in (None, "uncertain")]
    agreement = ("disagreement" if len(set(votes)) > 1 else "insufficient" if len(votes) < 2
                 else "partial" if len(votes) < len(rows) else "agreement")
    s = e["effectiveSeverity"]
    observed = "uncertain" if e["evidenceConflict"] else "file-ignored" if e["ignored"] else "rule-disabled" if s == 0 else "rule-missing" if s is None else "rule-severity-changed" if s == 1 else "none"
    return dict(observed=observed, judgments=rows, agreement=agreement, advisoryOnly=True)


async def automatic_review(payload):
    if set(payload) != {"mode", "evidence"}:
        raise ValueError()
    primary = "deepseek-v4.1-flash-1017"
    request = dict(mode="collaborate", models=[primary, "glm-5.3", MODEL], evidence=payload["evidence"])
    _, evidence = validate_collaboration(request)
    if evidence["evidenceConflict"] or evidence["firstRecheckFailed"]:
        return await collaborate(request)
    try:
        result = await review(dict(mode="single", model=primary, evidence=evidence))
        vote, = result["judgments"]
        if vote["status"] == "ok" and vote.get("verdict") == result["observed"]:
            return result
    except Exception:
        vote = dict(model=primary, status="unavailable")
    return await collaborate(request, initial=vote)


@app.entrypoint
async def invoke(payload: dict) -> dict:
    try:
        if len(json.dumps(payload)) > 1024:
            raise ValueError()
        if payload == {"mode": "qwen-iam-check"}:
            return await asyncio.to_thread(check_qwen)
        if payload.get("mode") == "auto":
            result = await automatic_review(payload)
            result['traceId'] = uuid.uuid4().hex
            for j in result['judgments']:
                print(json.dumps(dict(event='sentinel_review', traceId=result['traceId'], observed=result['observed'], **{k:j.get(k) for k in ('model','status','verdict','httpStatus','responseHash')})), flush=True)
            return result
        if payload.get("mode") != "collaborate":
            raise ValueError()
        if MODEL in payload["models"]:
            return await collaborate(payload)
        return await review(payload)
    except Exception:
        return {"error": "review_unavailable"}


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=8080)
