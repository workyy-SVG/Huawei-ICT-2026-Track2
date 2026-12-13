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


def check_qwen():
    credentials = create_credential()
    if not (credentials.ak and credentials.sk and credentials.security_token):
        return {"model": MODEL, "status": "temporary_credentials_unavailable"}

    body = json.dumps({
        "model": MODEL,
        "stream": False,
        "enable_thinking": False,
        "max_tokens": 64,
        "messages": [
            {"role": "system", "content": "复核 ESLint 规则等级。只输出 rule-severity-changed 或 uncertain。"},
            {"role": "user", "content": "no-debugger 实测等级 1，期望等级 2，文件未忽略。"},
        ],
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
    matches = result.get("model") == MODEL and verdict == "rule-severity-changed"
    return {
        "model": MODEL,
        "status": "ok" if matches else "unexpected_response",
        "httpStatus": http_status,
        "matchesEvidence": matches,
    }
