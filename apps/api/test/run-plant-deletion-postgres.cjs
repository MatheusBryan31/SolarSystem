// Cluster descartável, sem .env e sem conexão com instâncias existentes.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawnSync } = require('node:child_process');

async function main() {
  const bin = process.env.POSTGRES_BIN || 'C:/Program Files/PostgreSQL/17/bin';
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'solarsystem-deletion-'));
  const data = path.join(folder, 'data');
  const executable = (name) => path.join(bin, name + (process.platform === 'win32' ? '.exe' : ''));
  function run(name, args, options = {}) {
    const result = spawnSync(executable(name), args, { encoding: 'utf8', windowsHide: true, ...options });
    if (result.status !== 0) throw new Error(result.stderr || result.stdout || String(result.error));
    return result.stdout;
  }
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  let started = false;
  try {
    run('initdb', ['-D', data, '-U', 'deletion_test', '-A', 'trust', '--encoding=UTF8', '--no-locale']);
    run(
      'pg_ctl',
      ['-D', data, '-l', path.join(folder, 'postgres.log'), '-o', `-h 127.0.0.1 -p ${port}`, '-w', 'start'],
      { stdio: 'ignore' },
    );
    started = true;
    run('createdb', [
      '-h',
      '127.0.0.1',
      '-p',
      String(port),
      '-U',
      'deletion_test',
      'solarsystem_permissions_validation',
    ]);
    const migrations = path.join(__dirname, '../prisma/migrations');
    for (const dir of fs.readdirSync(migrations).sort()) {
      const sql = path.join(migrations, dir, 'migration.sql');
      if (dir === '20261129050000_complete_plant_deletion') {
        run('psql', [
          '-X',
          '-h',
          '127.0.0.1',
          '-p',
          String(port),
          '-U',
          'deletion_test',
          '-d',
          'solarsystem_permissions_validation',
          '-v',
          'ON_ERROR_STOP=1',
          '-c',
          `
          INSERT INTO plants (id,name,origin,updated_at) VALUES ('migration-fixture','Cadastro anterior','MANUAL',NOW());
          INSERT INTO plant_audit_events (id,plant_id,operation,details) VALUES ('migration-fixture','migration-fixture','CREATE','{}');
          INSERT INTO security_audit_events (action,entity_type,entity_id,actor_id) VALUES ('created','migration-fixture','migration-fixture','fixture');
        `,
        ]);
      }
      if (fs.existsSync(sql))
        run('psql', [
          '-X',
          '-h',
          '127.0.0.1',
          '-p',
          String(port),
          '-U',
          'deletion_test',
          '-d',
          'solarsystem_permissions_validation',
          '-v',
          'ON_ERROR_STOP=1',
          '-f',
          sql,
        ]);
    }
    run('psql', [
      '-X',
      '-h',
      '127.0.0.1',
      '-p',
      String(port),
      '-U',
      'deletion_test',
      '-d',
      'solarsystem_permissions_validation',
      '-v',
      'ON_ERROR_STOP=1',
      '-c',
      `DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM plants p JOIN plant_audit_events a ON a.plant_id=p.id
        JOIN security_audit_events s ON s.entity_id=p.id WHERE p.id='migration-fixture'
        AND p.name='Cadastro anterior' AND a.live_plant_id=p.id AND a.operation='CREATE'
        AND s.action='created' AND s.actor_id='fixture' AND s.plant_name IS NULL AND s.actor_role IS NULL)
      THEN RAISE EXCEPTION 'Migration alterou registros existentes'; END IF;
    END $$;`,
    ]);
    console.log(`PostgreSQL isolado: 127.0.0.1:${port}; migrations SQL validadas.`);
    const result = spawnSync(
      process.execPath,
      [
        '--experimental-vm-modules',
        path.resolve(__dirname, '../../../node_modules/jest/bin/jest.js'),
        '--config',
        path.join(__dirname, 'jest-e2e.json'),
        '--runInBand',
        'tenant-isolation',
        'integration-deletion',
        'demo-plants',
        'plants-map',
        'demo-coordinates',
        'plants-cadastro',
        'plant-deletion',
        'seed-demo',
        'persistencia',
        'seed-demo-dados',
        'relatorios-isolamento',
        'desempenho-listagem',
      ],
      {
        stdio: 'inherit',
        windowsHide: true,
        env: {
          ...process.env,
          SOLARSYSTEM_PERMISSIONS_TEST_DATABASE_URL: `postgresql://deletion_test@127.0.0.1:${port}/solarsystem_permissions_validation?schema=public`,
        },
      },
    );
    if (result.status !== 0) throw new Error('Falha nos testes PostgreSQL isolados.');
  } finally {
    if (started) run('pg_ctl', ['-D', data, '-m', 'fast', '-w', 'stop']);
    console.log(`Cluster descartável parado. Evidências locais: ${folder}`);
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
