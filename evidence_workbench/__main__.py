"""Single ADIP research launcher; existing module-specific commands remain valid."""
import importlib
import sys
from .config import PACKAGE

COMMANDS = {
    'serve': ('v4.app', 'Start the isolated dashboard'),
    'doctor': ('release', 'Check local configuration, datasets and evidence'),
    'verify': ('release', 'Verify a running simulation and export a report'),
    'audit': ('audit', 'Read-only assignment, routing and motion audit'),
    'performance': ('performance', 'Run isolated performance and contention experiments'),
    'roads': ('road_network', 'Import or inspect OSM topology'),
    'buildings': ('buildings', 'Extract or inspect OSM buildings'),
    'routing': ('routing', 'Run a read-only route experiment'),
    'stress': ('v4.stress', 'Run seeded simulator stress tests'),
    'benchmark': ('benchmark_v4', 'Run the existing v4 external benchmark'),
    'benchmark-v5': ('benchmark_v5', 'Run the extended ML benchmark'),
    'intelligence': ('intelligence', 'Run Laya evaluation research'),
    'hybrid': ('hybrid', 'Run hybrid intelligence research'),
}


def main():
    if len(sys.argv) < 2 or sys.argv[1] in ('-h', '--help'):
        print('Usage: python -m evidence_workbench COMMAND [options]')
        for name, (_, description) in COMMANDS.items():
            print(f'  {name:15} {description}')
        return 0
    action = sys.argv.pop(1)
    if action not in COMMANDS:
        print(f'Unknown command: {action}. Use --help.', file=sys.stderr)
        return 2
    # Earlier benchmark scripts use sibling imports. Keep compatibility.
    if action.startswith('benchmark'):
        sys.path.insert(0, str(PACKAGE))
    try:
        mod = importlib.import_module('.' + COMMANDS[action][0], __package__)
    except ModuleNotFoundError as e:
        if (e.name or '').split('.')[0] not in ('pandas', 'catboost', 'lightgbm', 'xgboost'):
            raise
        print(f"'{action}' needs {e.name}. Install the research packages: "
              "pip install 'adip[research]'", file=sys.stderr)
        return 2
    if action in ('doctor', 'verify'):
        return mod.main(action)
    return mod.main()


if __name__ == '__main__':
    raise SystemExit(main())
