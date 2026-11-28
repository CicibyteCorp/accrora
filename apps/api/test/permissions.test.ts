import { test } from 'node:test';
import assert from 'node:assert/strict';
import { roles } from '@accrora/api-client/contract';
import { can, canChangeRole, permissionMatrix } from '../src/permissions.ts';

test('only owners and admins manage members, invitations and read the audit log', () => {
  for (const role of roles) {
    const manager = role === 'owner' || role === 'admin';
    assert.equal(can(role, 'members.manage'), manager, role);
    assert.equal(can(role, 'invitations.manage'), manager, role);
    assert.equal(can(role, 'audit.read'), manager, role);
    assert.equal(can(role, 'organization.update'), manager, role);
  }
});

test('every member can read the organization and the team', () => {
  for (const role of roles) {
    assert.ok(can(role, 'organization.read'));
    assert.ok(can(role, 'members.read'));
  }
});

test('ownership is granted and changed only by an owner', () => {
  assert.equal(canChangeRole('admin', 'member', 'owner'), false);
  assert.equal(canChangeRole('admin', 'owner', 'member'), false);
  assert.equal(canChangeRole('admin', 'member', 'accountant'), true);
  assert.equal(canChangeRole('owner', 'member', 'owner'), true);
  assert.equal(canChangeRole('member', 'viewer', 'member'), false);
});

test('the matrix only names known roles', () => {
  for (const allowed of Object.values(permissionMatrix)) {
    for (const role of allowed) assert.ok(roles.includes(role));
  }
});
