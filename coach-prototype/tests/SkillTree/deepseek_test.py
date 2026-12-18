"""Run with python3 -B tests/SkillTree/deepseek_test.py. No external requests."""
import json
import io
import importlib.util
from http.client import HTTPConnection
from pathlib import Path
from threading import Thread
import unittest
from unittest.mock import patch

path = Path(__file__).resolve().parents[2] / 'prototypes' / 'SkillTree' / 'ai' / 'deepseek.py'
spec = importlib.util.spec_from_file_location('relay', path)
relay = importlib.util.module_from_spec(spec)
spec.loader.exec_module(relay)


class RelayTest(unittest.TestCase):
    def test_tree(self):
        goal = '从零开始做出可使用的网页应用'
        sample = dict(action='tree', goal=goal, level='零基础', count=9, entries=['不得发送'])
        payload = relay.payload(sample)
        self.assertEqual(json.loads(payload['messages'][1]['content']),
                         {'学习目标':goal, '当前基础':'零基础', '节点数量上限':9})
        self.assertNotIn('不得发送', str(payload))
        self.assertEqual(payload['response_format']['type'], 'json_object')
        for change in [{'goal':' '}, {'count':17}, {'count':4}, {'level':5}, {'count':True}]:
            with self.assertRaises(ValueError):
                relay.payload({**sample, **change})
        with patch.object(relay, 'build_opener') as opener:
            for count in [9,10]:
                content = {'title':'网页应用','nodes':[{}]*count}
                response = {'choices':[{'message':{'content':json.dumps(content)}}]}
                opener.return_value.open.return_value = io.BytesIO(json.dumps(response).encode())
                if count == 9:
                    self.assertEqual(relay.generate(sample,'fake'), content)
                else:
                    with self.assertRaises(ValueError):
                        relay.generate(sample,'fake')

    def test_payload(self):
        sample = {'action':'usage', 'names':['制作表格'], 'count':1, 'entries':['不应发送']}
        request = relay.payload(sample)
        self.assertNotIn('不应发送', str(request))
        self.assertEqual(json.loads(request['messages'][1]['content']), sample['names'])
        for change in [{'action':'expand'}, {'count':6}, {'count':0}, {'names':['']}, {'action':'other'}]:
            with self.assertRaises(ValueError):
                relay.payload({**sample, **change})

    def test_loopback(self):
        with relay.HTTPServer(('127.0.0.1',0), relay.Handler) as server:
            server.token = 'test-only'
            server.key = 'fake'
            thread = Thread(target=server.serve_forever, daemon=True)
            thread.start()
            self.addCleanup(server.shutdown)
            def send(method, origin='null', token='test-only'):
                connection = HTTPConnection('127.0.0.1', server.server_port, timeout=3)
                body = json.dumps({'action':'expand','names':['绘图','汇报'],'count':1})
                connection.request(method, '/skills', body, {'Origin':origin,'X-Skill-Token':token})
                response = connection.getresponse()
                status, data = response.status, json.load(response)
                connection.close()
                return status, data
            with patch.object(relay, 'build_opener') as opener:
                self.assertEqual(send('OPTIONS')[0],200)
                self.assertEqual(send('POST',origin='https://example.org')[0],403)
                self.assertEqual(send('POST',token='wrong')[0],403)
                opener.assert_not_called()
                item = {'name':'做简报','usage':'汇报关键变化'}
                content = json.dumps({'items':[item,item]})
                response = {'choices':[{'message':{'content':content}}]}
                opener.return_value.open.return_value = io.BytesIO(json.dumps(response).encode())
                self.assertEqual(send('POST'),(200,{'items':[item]}))
                req=opener.return_value.open.call_args[0][0]
                self.assertEqual(req.full_url, relay.ENDPOINT)
                self.assertEqual(req.headers['Authorization'], 'Bearer fake')
            server.shutdown()
            thread.join(2)


if __name__ == '__main__':
    unittest.main()
