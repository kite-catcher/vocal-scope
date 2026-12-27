import unittest

from register_summary import score, paired_delta, validate, match_pitch
from register_study import stress
import numpy as np


def case(key, truth, before, after, point='a'):
    return dict(pcmHash=key, rate=44100, truth=truth, split='test',room='hall',point=point,
                base=dict(pred=before),pred=after,features={})


class RegisterReviewTest(unittest.TestCase):
    def test_two_directions_and_abstentions(self):
        data=[case('1','chest','falsetto','chest'),case('2','falsetto','chest','falsetto'),
              case('3','falsetto','falsetto','chest'),case('4','chest','light_mix','light_mix')]
        r=score(data,'both')
        self.assertEqual((r['f2c'],r['c2f'],r['hits'],r['other']),(1,0,2,1))
        self.assertEqual((r['fixed'],r['broken']),(2,1))
        self.assertEqual(score(data,'toChest')['c2f'],0)
        # The missed falsetto stays wrong, and changing only toward chest adds one more.
        self.assertEqual(score(data,'toChest')['f2c'],2)
        self.assertEqual(score(data,'toChest')['broken'],1)
        self.assertEqual(score(data,'toFalsetto')['f2c'],0)

    def test_pairs_cluster_by_original_and_require_complete_points(self):
        rows=[case('1','falsetto','chest','falsetto',p) for p in 'ab']
        self.assertEqual(score(rows,'base')['affectedF'],1)
        self.assertEqual(paired_delta(rows,'falsetto'),(-100.,-100.,-100.))
        validate(rows,1,2)
        for extra in [rows[:1],[case('1','chest','chest','chest','c')],
                      [case('1','falsetto','chest','light_mix','c')]]:
            with self.assertRaises(ValueError):
                validate(rows+extra,1,3)

    def test_match_pitch_without_reusing_sources_or_crossing_split(self):
        data=[]
        for key,truth,hz,split in [('a','chest',220,'test'),('b','falsetto',221,'test'),
                                   ('c','chest',221,'train'),('d','falsetto',260,'train'),
                                   ('e','falsetto',220.1,'test'),('f','chest',None,'test')]:
            r=case(key,truth,truth,truth)
            r['base']['medianHz']=hz
            r['split']=split
            data.append(r)
        self.assertEqual(match_pitch(data),{(44100,'a'),(44100,'e')})
        self.assertEqual(match_pitch(data[::-1]),match_pitch(data))

    def test_unanimous_vote_sensitivity_only_protects_chest(self):
        item=case('1','chest','chest','falsetto')
        item['base'].update(voiced=18,counts=dict(chest=18))
        self.assertEqual(score([item],'protectChest')['broken'],0)
        item['base']['counts']['chest']=17
        self.assertEqual(score([item],'protectChest')['broken'],1)
        with self.assertRaises(ValueError):
            score([item],'typo')

    def test_filter_and_background_keep_shape_and_input(self):
        x=np.sin(np.arange(11025)*.2)*.3
        copy=x.copy()
        y=stress(x,22050,np.cos(np.arange(22050)*.1))
        self.assertEqual(set(y),{'rolloff','noise10'})
        for z in y.values():
            self.assertEqual(len(z),len(x))
            self.assertTrue(np.max(np.abs(z))<=1)
            self.assertFalse(np.array_equal(x,z))
        np.testing.assert_array_equal(x,copy)
