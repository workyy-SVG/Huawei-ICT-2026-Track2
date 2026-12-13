from pathlib import Path
from urllib.request import Request, build_opener, HTTPRedirectHandler
from urllib.error import HTTPError
import hashlib, json, uuid, zipfile, tempfile, sys
from importlib.util import module_from_spec,spec_from_file_location

host="defaultgw-mjtdmylbga.cn-southwest-2.huaweicloud-agentarts.com"
path="/runtimes/sentinel-review-runtime/invocations"
models=["glm-5.3","deepseek-v4.1-flash-1017"]
class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self,*args):
        return None

def signer():
    wheel=Path(__file__).resolve().parents[2]/"agentarts_sdk-0.1.13-py3-none-any.whl"
    if hashlib.sha256(wheel.read_bytes()).hexdigest()!="af3807cda4f2a6e18a79fba9ca2d8cc4f41e87877eeee3e1fa6243f95404a99a":
        raise ValueError()
    with tempfile.TemporaryDirectory() as d,zipfile.ZipFile(wheel) as z:
        f=z.extract("agentarts/sdk/utils/signer_v11.py",d)
        spec=spec_from_file_location("signer_v11",f)
        m=module_from_spec(spec)
        spec.loader.exec_module(m)
        return m.V11Signer

def call(ak,sk,token, qwen_iam=False, collaborate_qwen=False):
    selected = models + ["qwen3.7-flash"] if collaborate_qwen else models
    headers={"host":host,"content-type":"application/json","x-sdk-content-sha256":"UNSIGNED-PAYLOAD","x-hw-agentarts-session-id":str(uuid.uuid4())}
    if token:
        headers["x-security-token"]=token
    if ak and sk:
        headers=signer()(ak,sk,"cn-southwest-2").sign("POST",path,{},headers)
    evidence=dict(effectiveSeverity=1,ignored=False,probeExit=0,evidenceConflict=False,firstRecheckFailed=False)
    payload = {"mode": "qwen-iam-check"} if qwen_iam else dict(mode="collaborate",models=selected,evidence=evidence)
    req=Request("https://"+host+path,json.dumps(payload).encode(),headers)
    try:
        with build_opener(NoRedirect).open(req,timeout=115) as r:
            result=json.load(r)
        if not ak:
            return {"status":"unexpected_unsigned_success"}
        if result.get("error"):
            return {"status":"runtime_error"}
        if qwen_iam:
            verified = (
                result.get("model") == "qwen3.7-flash"
                and result.get("status") == "ok"
                and result.get("httpStatus") == 200
                and result.get("matchesEvidence") is True
            )
            return {"status": "received" if verified else "review_failed",
                    "model": result.get("model"), "proxyStatus": result.get("httpStatus"),
                    "runtimeStatus": result.get("status"), "matchesEvidence": verified}
        rows=result["judgments"]
        if len(rows)!=len(selected) or sorted(j["model"] for j in rows)!=sorted(selected):
            raise ValueError()
        votes=[]
        for j in rows:
            if j["status"] not in ("ok","invalid-opinion","unavailable") or j.get("verdict") not in (None,"none","rule-missing","rule-severity-changed","file-ignored","uncertain"):
                return {"status":"review_failed"}
            votes.append(dict(model=j["model"],status=j["status"],verdict=j.get("verdict")))
        if result.get("observed")!="rule-severity-changed": raise ValueError()
        if collaborate_qwen:
            passed = (result.get("advisoryOnly") is True and result.get("agreement") == "agreement"
                      and all(j["status"] == "ok" and j["verdict"] == result["observed"] for j in votes))
            return dict(status="received" if passed else "review_failed", judgments=votes,
                        observed=result["observed"], agreement=result.get("agreement"))
        valid=sum(v["status"]=="ok" and v["verdict"] not in (None,"uncertain") for v in votes)
        return dict(status="received" if valid>=2 else "review_failed",judgments=votes,observed=result["observed"])
    except HTTPError as e:
        return {"http":e.code}

if __name__=="__main__":
    if "--three" in sys.argv:
        models.append("glm-5.4")
    if "--probe" in sys.argv:
        signer()("test","test","cn-southwest-2").sign("POST",path,{},{"host":host})
        print(call("","",""))
    else:
        import getpass
        ak=getpass.getpass("Temporary IAM AK: ").strip()
        sk=getpass.getpass("Temporary IAM SK: ").strip()
        token=getpass.getpass("Temporary security token: ").strip()
        if not (ak and sk and token):
            sys.exit(1)
        try:
            result=call(ak,sk,token,qwen_iam="--qwen-iam" in sys.argv,
                        collaborate_qwen="--collaborate-qwen" in sys.argv)
        except Exception:
            result={"status":"invalid_response_or_network"}
        if result.get("status") != "received":
            print(result)
            sys.exit(1)
        print(result)
