import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
  CLASS_NAME_MAX,
  classListQuerySchema,
  classParamsSchema,
  createClassSchema,
  parseListQuery,
  updateClassSchema,
} from '../schemas/class.schemas.js';
import {
  toClassDetailDTO,
  toClassListDTO,
  toClassSummaryDTO,
  toRosterEntryDTO,
} from '../serializers/class.serializer.js';

/**
 * Feature 1 — Classes Management: DB-free unit coverage.
 *
 * Scope is deliberately narrow: validation contracts, DTO shaping, and static
 * guardrails on the route/service wiring. Nothing here opens a database
 * connection, spawns a process, or runs Prisma against PostgreSQL — the suite
 * imports only `zod`, `core/errors/errors.js`, and `core/utils/serialize.js`
 * (which imports the Prisma *package* for `Decimal`, never the client instance).
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MODULE_DIR = path.join(HERE, '..');

const readModuleFile = (...segments) =>
  readFileSync(path.join(MODULE_DIR, ...segments), 'utf8');

/**
 * Removes block and line comments before a source-level assertion.
 *
 * The docblocks in this module legitimately *name* the things the guardrails
 * forbid — "there is no `deleteClass`", "`authorize('TEACHER')`" — so scanning
 * raw text would match prose instead of code. Same technique as the D6
 * bootstrap guardrail.
 */
const stripComments = (source) =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

/** Removes `import ... from '...';` statements, including multi-line ones. */
const stripImports = (source) =>
  source.replace(/^import[\s\S]*?from\s+['"][^'"]+['"];/gm, '');

/** Runs a body through the create schema and returns the parsed body. */
const parseCreateBody = (body) => createClassSchema.parse({ body }).body;

describe('createClassSchema — BR-1.2 class name', () => {
  it('trims surrounding whitespace and keeps the inner text', () => {
    expect(parseCreateBody({ name: '  SIO 1ère année A  ' }).name).toBe(
      'SIO 1ère année A',
    );
  });

  it('accepts a single-character name', () => {
    expect(parseCreateBody({ name: 'A' }).name).toBe('A');
  });

  it('accepts a name of exactly the maximum length', () => {
    const name = 'a'.repeat(CLASS_NAME_MAX);
    expect(parseCreateBody({ name }).name).toHaveLength(CLASS_NAME_MAX);
  });

  it('rejects a name one character over the maximum', () => {
    expect(() =>
      parseCreateBody({ name: 'a'.repeat(CLASS_NAME_MAX + 1) }),
    ).toThrow();
  });

  it('rejects a whitespace-only name that would trim to empty', () => {
    expect(() => parseCreateBody({ name: '     ' })).toThrow();
  });

  it('rejects a missing name and a non-string name', () => {
    expect(() => parseCreateBody({})).toThrow();
    expect(() => parseCreateBody({ name: 42 })).toThrow();
  });
});

describe('createClassSchema — BR-1.3 class code', () => {
  it('accepts letters, digits, dot, underscore and hyphen', () => {
    expect(parseCreateBody({ name: 'C', code: 'SIO-1A_2.0' }).code).toBe(
      'SIO-1A_2.0',
    );
  });

  it('rejects characters outside the documented charset', () => {
    for (const code of ['SIO 1A', 'SIO/1A', 'SIO#1', 'SIO<1>']) {
      expect(() => parseCreateBody({ name: 'C', code })).toThrow();
    }
  });

  it('rejects a code longer than 32 characters', () => {
    expect(() =>
      parseCreateBody({ name: 'C', code: 'a'.repeat(33) }),
    ).toThrow();
  });

  it('normalizes an empty string to null so a cleared input clears the code', () => {
    expect(parseCreateBody({ name: 'C', code: '' }).code).toBeNull();
  });

  it('normalizes null to null', () => {
    expect(parseCreateBody({ name: 'C', code: null }).code).toBeNull();
  });

  it('leaves an omitted code undefined so create can apply its own default', () => {
    expect(parseCreateBody({ name: 'C' }).code).toBeUndefined();
  });
});

describe('createClassSchema — description and academic year', () => {
  it('normalizes an empty description to null', () => {
    expect(
      parseCreateBody({ name: 'C', description: '' }).description,
    ).toBeNull();
  });

  it('rejects a description over the maximum length', () => {
    expect(() =>
      parseCreateBody({ name: 'C', description: 'a'.repeat(2001) }),
    ).toThrow();
  });

  it('normalizes an empty academicYearId to null', () => {
    expect(
      parseCreateBody({ name: 'C', academicYearId: '' }).academicYearId,
    ).toBeNull();
  });

  it('keeps a supplied academicYearId for the service to authorise', () => {
    const id = '8f14e45f-ceea-467a-9a3f-1b2c3d4e5f60';
    expect(
      parseCreateBody({ name: 'C', academicYearId: id }).academicYearId,
    ).toBe(id);
  });
});

describe('createClassSchema — fields the client may not set', () => {
  it('drops teacherId so ownership can never be client-supplied', () => {
    const parsed = parseCreateBody({ name: 'C', teacherId: 'someone-else' });
    expect(parsed).not.toHaveProperty('teacherId');
  });

  it('drops status so lifecycle only changes through archive/restore', () => {
    const parsed = parseCreateBody({ name: 'C', status: 'ARCHIVED' });
    expect(parsed).not.toHaveProperty('status');
  });

  it('drops id, nameNormalized and archivedAt', () => {
    const parsed = parseCreateBody({
      name: 'C',
      id: 'x',
      nameNormalized: 'spoofed',
      archivedAt: '2020-01-01T00:00:00.000Z',
    });
    expect(parsed).not.toHaveProperty('id');
    expect(parsed).not.toHaveProperty('nameNormalized');
    expect(parsed).not.toHaveProperty('archivedAt');
  });
});

describe('updateClassSchema — BR-1.9 / BR-1.10', () => {
  const params = { classId: 'c1' };

  it('accepts a rename alone', () => {
    const parsed = updateClassSchema.parse({
      params,
      body: { name: '  New name  ' },
    });
    expect(parsed.body.name).toBe('New name');
  });

  it('accepts a description-only edit, including clearing it', () => {
    const parsed = updateClassSchema.parse({
      params,
      body: { description: '' },
    });
    expect(parsed.body.description).toBeNull();
  });

  it('rejects an empty body', () => {
    expect(() => updateClassSchema.parse({ params, body: {} })).toThrow();
  });

  it('rejects a body whose only field is a stripped, non-editable one', () => {
    expect(() =>
      updateClassSchema.parse({ params, body: { status: 'ARCHIVED' } }),
    ).toThrow();
  });

  it('drops teacherId from an update body', () => {
    const parsed = updateClassSchema.parse({
      params,
      body: { name: 'X', teacherId: 'other' },
    });
    expect(parsed.body).not.toHaveProperty('teacherId');
  });

  it('rejects a blank name, because renaming to empty is not a rename', () => {
    expect(() =>
      updateClassSchema.parse({ params, body: { name: '   ' } }),
    ).toThrow();
  });
});

describe('classParamsSchema', () => {
  it('requires a non-empty classId', () => {
    expect(() =>
      classParamsSchema.parse({ params: { classId: '' } }),
    ).toThrow();
    expect(() => classParamsSchema.parse({ params: {} })).toThrow();
  });

  it('accepts a bounded identifier', () => {
    expect(
      classParamsSchema.parse({ params: { classId: 'abc' } }).params.classId,
    ).toBe('abc');
  });
});

describe('parseListQuery — api_contracts.md § 2 defaults', () => {
  it('applies the documented defaults to an empty query', () => {
    expect(parseListQuery({})).toEqual({
      page: 1,
      limit: 20,
      status: 'ACTIVE',
      sort: 'createdAt',
      order: 'desc',
    });
  });

  it('coerces string pagination values from the query string', () => {
    const parsed = parseListQuery({ page: '3', limit: '50' });
    expect(parsed.page).toBe(3);
    expect(parsed.limit).toBe(50);
  });

  it('accepts the ARCHIVED and ALL status filters', () => {
    expect(parseListQuery({ status: 'ARCHIVED' }).status).toBe('ARCHIVED');
    expect(parseListQuery({ status: 'ALL' }).status).toBe('ALL');
  });

  it('rejects an unknown status, sort field or order', () => {
    expect(() => parseListQuery({ status: 'DRAFT' })).toThrow();
    expect(() => parseListQuery({ sort: 'nameNormalized' })).toThrow();
    expect(() => parseListQuery({ order: 'sideways' })).toThrow();
  });

  it('caps limit at 100 and rejects limit=101', () => {
    expect(parseListQuery({ limit: '100' }).limit).toBe(100);
    expect(() => parseListQuery({ limit: '101' })).toThrow();
  });

  it('rejects page 0 and a negative page', () => {
    expect(() => parseListQuery({ page: '0' })).toThrow();
    expect(() => parseListQuery({ page: '-1' })).toThrow();
  });

  it('rejects a non-numeric page', () => {
    expect(() => parseListQuery({ page: 'first' })).toThrow();
  });

  it('trims a search term and keeps it optional', () => {
    expect(parseListQuery({ search: '  SIO  ' }).search).toBe('SIO');
    expect(parseListQuery({}).search).toBeUndefined();
  });

  it('throws a 400-shaped error, not a raw ZodError', () => {
    expect.assertions(2);
    try {
      parseListQuery({ status: 'NOPE' });
    } catch (error) {
      expect(error.name).toBe('Error');
      expect(error.statusCode).toBe(400);
    }
  });
});

describe('classListQuerySchema is the same contract parseListQuery enforces', () => {
  it('validates the same object the middleware receives', () => {
    expect(classListQuerySchema.parse({ limit: '5' }).limit).toBe(5);
  });
});

describe('toClassSummaryDTO', () => {
  const row = {
    id: 'c1',
    teacherId: 't1',
    name: 'SIO 1ère année A',
    nameNormalized: 'sio 1ère année a',
    code: 'SIO-1A',
    description: null,
    status: 'ACTIVE',
    academicYearId: null,
    archivedAt: null,
    createdAt: new Date('2026-09-01T08:00:00.000Z'),
    updatedAt: new Date('2026-09-02T09:30:00.000Z'),
    _count: { enrollments: 32, versionClasses: 4 },
  };

  it('serializes dates as UTC ISO-8601 strings', () => {
    const dto = toClassSummaryDTO(row);
    expect(dto.createdAt).toBe('2026-09-01T08:00:00.000Z');
    expect(dto.updatedAt).toBe('2026-09-02T09:30:00.000Z');
    expect(dto.archivedAt).toBeNull();
  });

  it('publishes the counters as integers', () => {
    const dto = toClassSummaryDTO(row);
    expect(dto.studentCount).toBe(32);
    expect(dto.assessmentCount).toBe(4);
  });

  it('never leaks teacherId or nameNormalized', () => {
    const dto = toClassSummaryDTO(row);
    expect(dto).not.toHaveProperty('teacherId');
    expect(dto).not.toHaveProperty('nameNormalized');
  });

  it('defaults absent counters to zero', () => {
    const dto = toClassSummaryDTO({ ...row, _count: undefined });
    expect(dto.studentCount).toBe(0);
    expect(dto.assessmentCount).toBe(0);
  });

  it('normalizes an absent code and description to null', () => {
    const dto = toClassSummaryDTO({
      ...row,
      code: undefined,
      description: undefined,
    });
    expect(dto.code).toBeNull();
    expect(dto.description).toBeNull();
  });

  it('returns null for an absent row', () => {
    expect(toClassSummaryDTO(null)).toBeNull();
    expect(toClassSummaryDTO(undefined)).toBeNull();
  });
});

describe('toRosterEntryDTO', () => {
  it('flattens the student profile into a read-only roster row', () => {
    const dto = toRosterEntryDTO({
      id: 'e1',
      studentProfileId: 'sp1',
      status: 'ACTIVE',
      enrolledAt: new Date('2026-09-10T10:00:00.000Z'),
      endedAt: null,
      studentProfile: {
        studentNumber: 'STU-7K4M2QC9',
        firstName: 'Yassine',
        lastName: 'El Amrani',
      },
    });

    expect(dto).toEqual({
      enrollmentId: 'e1',
      studentProfileId: 'sp1',
      studentNumber: 'STU-7K4M2QC9',
      firstName: 'Yassine',
      lastName: 'El Amrani',
      enrollmentStatus: 'ACTIVE',
      enrolledAt: '2026-09-10T10:00:00.000Z',
      endedAt: null,
    });
  });

  it('nulls the profile fields when the relation was not loaded', () => {
    const dto = toRosterEntryDTO({
      id: 'e1',
      studentProfileId: 'sp1',
      status: 'ACTIVE',
    });
    expect(dto.studentNumber).toBeNull();
    expect(dto.firstName).toBeNull();
  });
});

describe('toClassDetailDTO', () => {
  it('adds the roster to the summary shape', () => {
    const dto = toClassDetailDTO({
      id: 'c1',
      name: 'A',
      status: 'ACTIVE',
      _count: { enrollments: 1, versionClasses: 0 },
      enrollments: [
        {
          id: 'e1',
          studentProfileId: 'sp1',
          status: 'ACTIVE',
          studentProfile: {},
        },
      ],
    });

    expect(dto.id).toBe('c1');
    expect(dto.roster).toHaveLength(1);
    expect(dto.roster[0].enrollmentId).toBe('e1');
  });

  it('returns an empty roster when enrollments were not included', () => {
    const dto = toClassDetailDTO({ id: 'c1', name: 'A', status: 'ACTIVE' });
    expect(dto.roster).toEqual([]);
  });
});

describe('toClassListDTO', () => {
  it('computes totalPages from total and limit', () => {
    const dto = toClassListDTO({
      items: [{ id: 'a' }, { id: 'b' }],
      total: 45,
      page: 1,
      limit: 20,
    });
    expect(dto.items).toHaveLength(2);
    expect(dto.total).toBe(45);
    expect(dto.totalPages).toBe(3);
  });

  it('reports zero pages for an empty result set', () => {
    expect(toClassListDTO({ items: [], total: 0, page: 1, limit: 20 })).toEqual(
      {
        items: [],
        total: 0,
        page: 1,
        limit: 20,
        totalPages: 0,
      },
    );
  });

  it('avoids a division by zero when the limit is zero', () => {
    expect(
      toClassListDTO({ items: [], total: 5, page: 1, limit: 0 }).totalPages,
    ).toBe(0);
  });
});

describe('route wiring guardrails — static source checks', () => {
  const routesSource = stripComments(
    readModuleFile('routes', 'class.routes.js'),
  );
  const serviceSource = stripComments(
    readModuleFile('services', 'class.service.js'),
  );

  it('offers no DELETE route, because BR-1.8 forbids hard deletion', () => {
    expect(routesSource).not.toMatch(/router\.delete\s*\(/);
  });

  it('defines exactly six :classId routes', () => {
    expect(routesSource.match(/'\/:classId/g)).toHaveLength(6);
  });

  it('mounts loadOwnedClass on each of those six routes', () => {
    expect(routesSource.match(/\bloadOwnedClass,/g)).toHaveLength(6);
  });

  it('keeps authorize(TEACHER) on every chain', () => {
    expect(routesSource.match(/authorize\('TEACHER'\)/g)).toHaveLength(4);
  });

  it('gates class reads and writes on the class permissions', () => {
    expect(routesSource).toContain("requirePermission('classes:read')");
    expect(routesSource).toContain("requirePermission('classes:write')");
  });

  it('gates the sub-resource routes on their own domain permission', () => {
    expect(routesSource).toContain("requirePermission('students:read')");
    expect(routesSource).toContain("requirePermission('enrollments:write')");
  });

  it('gates every chain on authenticate', () => {
    expect(
      stripImports(routesSource).match(/^\s+authenticate,$/gm),
    ).toHaveLength(4);
  });

  it('exposes no delete operation on the service', () => {
    expect(serviceSource).not.toMatch(/deleteClass|classGroup\.delete\b/);
  });

  it('re-asserts ownership before every mutation', () => {
    expect(
      serviceSource.match(/assertOwnedBy\(classGroup, teacherId\);/g),
    ).toHaveLength(3);
  });

  it('scopes the detail read by teacherId in the query itself', () => {
    expect(serviceSource).toContain('where: { id: classId, teacherId }');
  });

  it('scopes the list query by teacherId', () => {
    expect(serviceSource).toContain('const where = { teacherId };');
  });
});
