"""Тести збирача доріг: хто може їхати шляхом і в який бік. python3 -m unittest discover -s tests"""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'build'))
from build_roads import car_dirs, is_cobble  # noqa: E402


class CarDirs(unittest.TestCase):
    def test_zvychajna_doroha_v_obydva_boky(self):
        self.assertEqual(car_dirs({'highway': 'primary'}), (True, True))

    def test_odnostoronnia(self):
        self.assertEqual(car_dirs({'oneway': 'yes'}), (True, False))
        self.assertEqual(car_dirs({'oneway': '-1'}), (False, True))

    def test_lyshe_dlia_avtobusiv(self):
        self.assertEqual(car_dirs({'access': 'no', 'bus': 'designated'}), (False, False))
        self.assertEqual(car_dirs({'motor_vehicle': 'no', 'psv': 'yes'}), (False, False))
        self.assertEqual(car_dirs({'access': 'psv'}), (False, False))
        self.assertEqual(car_dirs({'motor_vehicle': 'delivery'}), (False, False))

    def test_avtobusna_smuha_v_odyn_bik(self):
        # проти напрямку шляху — лише автобуси: легковикам лише вперед
        self.assertEqual(car_dirs({'motor_vehicle:backward': 'no', 'bus:backward': 'designated'}), (True, False))
        self.assertEqual(car_dirs({'vehicle:forward': 'no'}), (False, True))
        self.assertEqual(car_dirs({'access:forward': 'psv'}), (False, True))

    def test_odnostoronnia_i_zaborona_vpered_nikudy(self):
        self.assertEqual(car_dirs({'oneway': 'yes', 'motor_vehicle:forward': 'no'}), (False, False))

    def test_konkretnishyi_kliuch_dozvoliaie(self):
        self.assertEqual(car_dirs({'access': 'no', 'motor_vehicle': 'yes'}), (True, True))
        self.assertEqual(car_dirs({'access': 'destination'}), (True, True))

    # справжні теги з OSM (грудень 2026): Шевченка біля Залізничної — назад одна смуга, і та автобусна
    def test_usi_smuhy_v_napriamku_avtobusni(self):
        shevchenka = {'lanes:forward': '3', 'lanes:backward': '1', 'lanes:bus:forward': '1', 'lanes:bus:backward': '1',
                      'bus:lanes': 'yes|no|no|yes', 'oneway:bus': 'no'}
        self.assertEqual(car_dirs(shevchenka), (True, False))

    def test_kilkist_smuh_v_napriamku_z_zahalnoi(self):
        # lanes:backward нема, але lanes=3 і lanes:forward=2 → назад одна смуга, автобусна
        self.assertEqual(car_dirs({'lanes': '3', 'lanes:forward': '2', 'lanes:bus:forward': '1', 'lanes:bus:backward': '1'}), (True, False))
        # смуг невідомо скільки — не вгадуємо
        self.assertEqual(car_dirs({'lanes:forward': '2', 'lanes:psv:backward': '1'}), (True, True))

    def test_avtobusna_smuha_ale_ye_i_zvychaini(self):
        self.assertEqual(car_dirs({'lanes:backward': '2', 'lanes:bus:backward': '1', 'lanes:forward': '2'}), (True, True))
        self.assertEqual(car_dirs({'lanes:backward': '3', 'lanes:bus:backward': '1', 'vehicle:lanes:backward': 'no|yes|yes'}), (True, True))

    def test_dostup_po_smuhakh_zakryvaie_vsi(self):
        self.assertEqual(car_dirs({'motor_vehicle:lanes:backward': 'no|no'}), (True, False))

    def test_odnostoronnia_z_usima_avtobusnymy(self):
        self.assertEqual(car_dirs({'oneway': 'yes', 'lanes': '1', 'lanes:bus': '1'}), (False, False))
        self.assertEqual(car_dirs({'oneway': 'yes', 'lanes': '2', 'lanes:bus': '1'}), (True, False))

    def test_reversyvna_ne_dlia_marshrutu(self):
        self.assertEqual(car_dirs({'oneway': 'reversible'}), (False, False))


class Cobble(unittest.TestCase):
    """Бруківка будить дитину — у режимі «Дорога для сну» її оминаємо."""

    def test_brukivka(self):
        for s in ('sett', 'cobblestone', 'unhewn_cobblestone'):
            self.assertTrue(is_cobble({'surface': s}), s)

    def test_ne_brukivka(self):
        for t in ({'surface': 'paving_stones'}, {'surface': 'asphalt'}, {}):
            self.assertFalse(is_cobble(t), t)


if __name__ == '__main__':
    unittest.main()
