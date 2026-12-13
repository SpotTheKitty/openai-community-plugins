"""Compare a real NX export to the placed reference solid via two OCCT cuts."""
import importlib.util
import json
import os
import subprocess
import sys
import unittest
from pathlib import Path

PACKAGE = Path(__file__).resolve().parents[2] / "plugins/siemens-nx"
EXAMPLE = PACKAGE / "examples/port-shift"
RUNTIME = PACKAGE / "runtime/check_fit.py"


def compare(path, center):
    # Use the same reader as the standalone checker. These two differences
    # examine the whole panel, including material well away from the board.
    from OCP.BRepAlgoAPI import BRepAlgoAPI_Cut

    spec = importlib.util.spec_from_file_location("check_fit", RUNTIME)
    fit = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(fit)
    fit.Message.DefaultMessenger_s().ChangePrinters().Clear()
    key = {"0": "step/panel-a.step", "2": "step/panel-b.step"}[center]
    entry = fit.decode(fit.read(EXAMPLE / "cases.json"))["files"][key]
    nominal_bytes = fit.read(EXAMPLE / key)
    fit.require(fit.sha(nominal_bytes) == entry["sha256"], "Reference changed.")
    actual_bytes = fit.read(path)
    actual = fit.reopen(actual_bytes, "export", 1)[0][1]
    nominal = fit.reopen(nominal_bytes, "reference", 1)[0][1]

    def difference(left, right):
        cut = BRepAlgoAPI_Cut(left, right)
        fit.require(cut.IsDone() and not cut.Shape().IsNull()
                    and fit.BRepCheck_Analyzer(cut.Shape()).IsValid(), "Incomplete difference.")
        parts = fit.TopExp_Explorer(cut.Shape(), fit.TopAbs_SOLID)
        total = 0.0
        while parts.More():
            total += fit.volume(parts.Current())
            parts.Next()
        return total

    report = {"actual_sha256": fit.sha(actual_bytes), "reference_sha256": entry["sha256"],
                  "actual_volume_mm3": fit.volume(actual), "reference_volume_mm3": fit.volume(nominal),
                  "missing_mm3": difference(nominal, actual), "extra_mm3": difference(actual, nominal),
                  "engine": "Open CASCADE via OCP " + fit.OCP.__version__}
    fit.require(fit.sha(fit.read(path)) == report["actual_sha256"], "Export changed during comparison.")
    report["matches"] = (report["missing_mm3"] + report["extra_mm3"] <= 0.01
                         and abs(report["actual_volume_mm3"] - entry["volume_mm3"]) <= 0.01)
    return report


class SolidComparison(unittest.TestCase):
    @unittest.skipUnless(os.environ.get("SIEMENS_NX_FIT_PYTHON"), "Optional OCCT fit runtime")
    def test_coincident_shifted_and_wider_solids(self):
        for panel, center, removed, added in (("a", "0", 0, 0), ("b", "2", 0, 0),
                                               ("b", "0", 32, 32), ("wide", "0", 48, 0)):
            with self.subTest(panel=panel, center=center):
                proc = subprocess.run([os.environ["SIEMENS_NX_FIT_PYTHON"], "-I", "-B",
                                       str(Path(__file__).resolve()), "--compare",
                                       str(EXAMPLE / f"step/panel-{panel}.step"), center],
                                      capture_output=True, text=True, timeout=120, check=True)
                measured = json.loads(proc.stdout)
                self.assertAlmostEqual(measured["missing_mm3"], removed, places=5)
                self.assertAlmostEqual(measured["extra_mm3"], added, places=5)
                self.assertEqual(measured["matches"], not (removed or added))


if __name__ == "__main__":
    if len(sys.argv) == 4 and sys.argv[1] == "--compare":
        print(json.dumps(compare(Path(sys.argv[2]), sys.argv[3]), allow_nan=False))
    else:
        unittest.main()
