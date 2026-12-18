"""Launcher control-flow tests. Docker commands are simulated. Node runs the backup script for real."""
from pathlib import Path
import unittest, sys, tempfile, json, subprocess
from unittest.mock import patch
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import windows as lab

class Launcher(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix='test-azure-lab')
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        self.root = root
        self.primary = root / 'source'
        self.primary.mkdir()
        self.raw = json.dumps({'schema':1,'me':{'upn':'practice'},'resourceGroups':[{'name':'test'}],
            'resources':[{'type':'Microsoft.Compute/virtualMachines','name':'vm-lab'}], 'note':'தமிழ்'},ensure_ascii=False)
        (self.primary/'nube.json').write_bytes(self.raw.encode('utf-8'))
        self.switched = False
        self.volume = lab.VOLUME
        self.mount = self.volume
        self.damage = False
        for obj,name,value in [(lab,'ROOT',root),(lab,'COPY',root/'current'),(lab,'docker',self.fake),
          (lab.shutil,'which',lambda x:'docker'),(lab.webbrowser,'open',lambda x:None),
          (lab,'state',lambda:{'keys':{'azlab:cloud:v1':self.raw},'mirror':'ready','revs':{'azlab:cloud:v1':'abc'}})]:
            ctx=patch.object(obj,name,value)
            ctx.start()
            self.addCleanup(ctx.stop)

    def fake(self,*args,**kwargs):
        if args[0]=='info':return 'linux'
        if args[0]=='context':return 'npipe:////./pipe/dockerDesktopLinuxEngine'
        if args[0]=='ps':return 'azure-lab'
        if args[0]=='inspect':return json.dumps([{'Mounts':[{'Destination':'/data','Name':self.mount}],
           'Config':{'Image':lab.IMAGE,'Labels':{'com.docker.compose.project':'azure-lab'}},'State':{'Running':True}}])
        if args[0]=='volume':return self.volume
        if args[0]=='run':
            assert 'type=volume,source=azlab-data,target=/data,readonly' in args
            out=next((self.root/'backups').iterdir())
            script=args[-1].replace('/data/',self.primary.as_posix()+'/').replace('/backup/',out.as_posix()+'/')
            receipt=subprocess.check_output(['node','-e',script],text=True)
            if self.damage: (out/'nube.json').write_text('corrupt')
            return receipt
        if args[0]=='compose':
            if 'build' in args: return ''
            self.assertIn('up',args)
            self.switched = True
            (lab.COPY/'nube.json').write_bytes(self.raw.encode('utf-8'))
            (lab.COPY/'inventory.json').write_text('{"revision":"abc"}')
            return ''
        raise AssertionError(args)

    def test_backup_and_verify(self):
        lab.main('install')
        self.assertTrue(self.switched)
        self.assertEqual(next((self.root/'backups').glob('*/nube.json')).read_bytes(), self.raw.encode())
        lab.main('check')
        lab.main('start')

    def test_other_volume(self):
        self.mount='different'
        with self.assertRaisesRegex(ValueError,'Unexpected container'):lab.main('install')
        self.assertFalse(self.switched)

    def test_missing_volume(self):
        self.volume=''
        with self.assertRaisesRegex(ValueError,'volume not found'):lab.main('install')
        self.assertFalse(self.switched)

    def test_checksum_failure(self):
        self.damage=True
        with self.assertRaisesRegex(ValueError,'verification failed'):lab.main('install')
        self.assertFalse(self.switched)

    def test_orphaned_copy(self):
        lab.COPY.mkdir()
        (lab.COPY/'academia.json').write_text('{}')
        with self.assertRaisesRegex(ValueError,'missing from Docker'):lab.main('install')
        self.assertFalse(self.switched)

class EngineStartup(unittest.TestCase):
    def setUp(self):
        for ctx in (patch.dict(lab.os.environ, {"DOCKER_HOST":"npipe:////./pipe/dockerDesktopLinuxEngine", "DOCKER_CONTEXT":""}),
                    patch.object(lab.shutil, "which", return_value="docker"),
                    patch.object(lab.time, "sleep")):
            ctx.start()
            self.addCleanup(ctx.stop)

    def test_cold_start(self):
        unavailable = subprocess.CalledProcessError(1, "docker info")
        with patch.object(lab, "docker", side_effect=[unavailable, "", unavailable, "linux"]) as run:
            lab.ensure_engine()
            self.assertEqual([c.args[0] for c in run.call_args_list], ["info", "desktop", "info", "info"])
            self.assertEqual(run.call_args_list[1].args, ("desktop", "start", "--detach"))

    def test_slow_engine_does_not_touch_storage(self):
        with patch.object(lab.time, "monotonic", side_effect=[0, 1, 125]), \
             patch.object(lab, "docker", side_effect=subprocess.TimeoutExpired("docker", 8)) as run:
            with self.assertRaisesRegex(ValueError, "unavailable"):
                lab.main("install")
            self.assertEqual([c.args[0] for c in run.call_args_list], ["info", "desktop", "info"])

    def test_windows_container_mode(self):
        with patch.object(lab, "docker", return_value="windows") as run:
            with self.assertRaisesRegex(ValueError, "Linux containers"):
                lab.main("start")
            self.assertEqual(run.call_count, 1)

    def test_remote_context_stops_before_docker_info(self):
        with patch.dict(lab.os.environ, {"DOCKER_HOST":"tcp://remote:2375"}), patch.object(lab,"docker") as run:
            with self.assertRaisesRegex(ValueError, "Remote"):
                lab.main("install")
            run.assert_not_called()

if __name__=='__main__': unittest.main()

