# SPDX-License-Identifier: AGPL-3.0-only
"""Run on Linux too, without needing an Apple account."""
import unittest
from ios_sdk import check_device_sdk, simulator_id


class SDKTests(unittest.TestCase):
    release = dict(DTSDKName='iphoneos27.2', DTXcode='2720', MinimumOSVersion='17.0')

    def test_device_sdk_and_deployment_target_are_independent(self):
        for sdk, xcode in [('iphoneos27.0', '2700'), ('iphoneos27.2', '2720'), ('iphoneos28.0', '2800')]:
            with self.subTest(sdk=sdk):
                check_device_sdk('Lukas', dict(self.release, DTSDKName=sdk, DTXcode=xcode))

    def test_old_simulator_or_invalid_sdks_fail(self):
        for sdk in ['iphoneos26.5', 'iphonesimulator27.2', 'iphoneos27beta', 'iphoneos027.2', '', None]:
            with self.subTest(sdk=sdk), self.assertRaisesRegex(SystemExit, 'VoiceScreen: iOS 27'):
                check_device_sdk('VoiceScreen', dict(self.release, DTSDKName=sdk))

    def test_older_toolchain_or_minimum_os_drift_fails(self):
        for field, value in [('DTXcode', '2650'), ('DTXcode', '27.2'), ('MinimumOSVersion', '27.0')]:
            with self.subTest(field=field, value=value), self.assertRaisesRegex(SystemExit, 'LukasWidgets:'):
                check_device_sdk('LukasWidgets', dict(self.release, **{field: value}))

    def test_missing_metadata_fails_closed(self):
        for key in self.release:
            with self.subTest(missing=key), self.assertRaises(SystemExit):
                check_device_sdk('Lukas', {k: v for k, v in self.release.items() if k != key})

    def test_device_is_selected_by_sdk_even_when_names_repeat(self):
        phone = 'iPhone 18 Pro'
        devices = {
            'com.apple.CoreSimulator.SimRuntime.iOS-27-0': [
                dict(name=phone, udid='other', isAvailable=True)],
            'com.apple.CoreSimulator.SimRuntime.iOS-27-2': [
                dict(name=phone, udid='offline', isAvailable=False),
                dict(name=phone, udid='wanted', isAvailable=True)]}
        for selector in (phone, 'wanted'):
            self.assertEqual(simulator_id(devices, '27.2', selector), 'wanted')
        self.assertEqual(simulator_id(devices, '27.2', 'other'), '')
        self.assertEqual(simulator_id(devices, '27.2', 'offline'), '')
        self.assertEqual(simulator_id(devices, '27.3', phone), '')


if __name__ == '__main__':
    unittest.main()
