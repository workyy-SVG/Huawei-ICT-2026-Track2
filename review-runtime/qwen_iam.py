import hashlib
import json
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, Request, build_opener

from agentarts.sdk.utils.metadata import create_credential
from agentarts.sdk.utils.signer_v11 import V11Signer

HOST = "sentinel-qwen-proxy-defaultgw-mjtdmylbga.cn-southwest-2.huaweicloud-agentarts.com"
PATH = "/inference/v1/chat/completions"
MODEL = "qwen3.7-flash"


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def check_qwen(evidence=None):
    credentials = create_credential()
    if not (credentials.ak and credentials.sk and credentials.security_token):
        return {"model": MODEL, "status": "temporary_credentials_unavailable"}

    messages = [
        {"role": "system", "content": "复核 ESLint 规则等级。只输出 rule-severity-changed 或 uncertain。"},
        {"role": "user", "content": "no-debugger 实测等级 1，期望等级 2，文件未忽略。"},
    ]
    if evidence is not None:
        messages = [
            {"role": "system", "content": "复核 ESLint no-debugger，期望等级 2。证据冲突时输出 uncertain。否则，文件被忽略输出 file-ignored。文件未被忽略时，实测等级 0 输出 rule-disabled，缺失输出 rule-missing，等级 1 输出 rule-severity-changed，等级 2 输出 none。只输出判定代码。"},
            {"role": "user", "content": (
                f"证据冲突：{'是' if evidence['evidenceConflict'] else '否'}。"
                f"文件被忽略：{'是' if evidence['ignored'] else '否'}。"
                f"实测等级：{evidence['effectiveSeverity'] if evidence['effectiveSeverity'] is not None else '缺失'}。"
                f"探针退出码：{evidence['probeExit']}。"
            )},
        ]
        if evidence['evidenceConflict']:
            messages[1]['content'] = '同一对象的证据互相矛盾，实测等级无法确定。空值表示未知，并非确认规则缺失。探针结果不足以消除矛盾。'
    body = json.dumps({
        "model": MODEL,
        "stream": False,
        "enable_thinking": False,
        "max_tokens": 64,
        "messages": messages,
    }).encode("utf-8")
    headers = {
        "host": HOST,
        "content-type": "application/json",
        "x-sdk-content-sha256": "UNSIGNED-PAYLOAD",
        "x-security-token": credentials.security_token,
    }
    signed = V11Signer(credentials.ak, credentials.sk, "cn-southwest-2").sign(
        "POST", PATH, {}, headers
    )
    request = Request("https://" + HOST + PATH, body, signed, method="POST")
    try:
        with build_opener(NoRedirect).open(request, timeout=20) as response:
            http_status = response.status
            result = json.loads(response.read(65537))
    except HTTPError as error:
        return {"model": MODEL, "status": "http_error", "httpStatus": error.code}

    verdict = result["choices"][0]["message"]["content"].strip()
    if evidence is not None:
        if (result.get("model") != MODEL or http_status != 200 or
                verdict not in ("file-ignored", "rule-disabled", "rule-missing", "rule-severity-changed", "none", "uncertain")):
            return {"model": MODEL, "status": "invalid-opinion"}
        return {"model": MODEL, "status": "ok", "verdict": verdict, "httpStatus": http_status, "responseHash": hashlib.sha256(json.dumps(result, sort_keys=True).encode()).hexdigest()[:20]}
    matches = result.get("model") == MODEL and verdict == "rule-severity-changed"
    return {
        "model": MODEL,
        "status": "ok" if matches else "unexpected_response",
        "httpStatus": http_status,
        "matchesEvidence": matches,
    }
