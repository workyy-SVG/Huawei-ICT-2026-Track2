import unittest
from unittest.mock import AsyncMock, Mock, patch
import sys

sdk = Mock()
sdk.AgentArtsRuntimeApp.return_value.entrypoint = lambda f: f
sdk.require_api_key.return_value = lambda f: f
with patch.dict(sys.modules, {"agentarts.sdk": sdk, "agentarts.sdk.utils.metadata": Mock(),
                              "agentarts.sdk.utils.signer_v11": Mock()}):
    import app

class Collaboration(unittest.IsolatedAsyncioTestCase):
    async def test_votes(self):
        verdict = "rule-severity-changed"
        models = ["glm-5.3", "deepseek-v4.1-flash-1017", app.MODEL]
        evidence = dict(effectiveSeverity=1, ignored=False, probeExit=0,
                        evidenceConflict=False, firstRecheckFailed=False)
        req = dict(mode="collaborate", models=models, evidence=evidence)
        def vote(m):
            return dict(model=m, status="ok", verdict=verdict)
        with patch.object(app, "check_qwen", return_value=vote(app.MODEL)) as q, patch.object(
                app, "review", new_callable=AsyncMock) as peers:
            peers.return_value = dict(judgments=list(map(vote, models[:2])))
            result = await app.invoke(req)
            self.assertEqual(result["agreement"], "agreement")
            self.assertEqual(result["judgments"], list(map(vote, models)))
            q.assert_called_once_with(evidence)
            self.assertEqual(peers.await_args.args[0]["evidence"], evidence)
            q.return_value = dict(vote(app.MODEL), verdict="none")
            self.assertEqual((await app.invoke(req))["agreement"], "disagreement")
            q.side_effect = TimeoutError
            self.assertEqual((await app.invoke(req))["agreement"], "partial")
            peers.return_value = dict(judgments=[vote(models[0])])
            self.assertEqual((await app.invoke(dict(req, models=models[::2])))["agreement"], "insufficient")
            self.assertEqual(peers.await_args.args[0]["mode"], "single")
            q.reset_mock()
            for bad in (dict(req, evidence=dict(evidence, extra="reject")), dict(req, models=[app.MODEL]*2)):
                self.assertIn("error", await app.invoke(bad))
            q.assert_not_called()
