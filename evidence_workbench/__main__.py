"""ADIP unified local launcher: serve, stress, benchmark."""
import sys
from pathlib import Path

def main():
    commands = {'serve':'v4.app','stress':'v4.stress','benchmark':'benchmark_v4'}
    if len(sys.argv)<2 or sys.argv[1] not in commands:
        print('Usage: python -m evidence_workbench {serve|stress|benchmark} [options]')
        return 2
    action=sys.argv.pop(1)
    if action=='benchmark':
        sys.path.insert(0,str(Path(__file__).resolve().parent))
        from .benchmark_v4 import main as run
    elif action=='stress':
        from .v4.stress import main as run
    else:
        from .v4.app import main as run
    return run()

if __name__=='__main__':
    raise SystemExit(main())
