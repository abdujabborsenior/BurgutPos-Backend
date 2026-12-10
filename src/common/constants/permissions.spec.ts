import {
  ALL_PERMISSIONS,
  normalizePermissions,
  Permission,
  permissionCatalog,
  REGULAR_PERMISSIONS,
} from './permissions';

describe('permission catalog', () => {
  it('has the 27 switches of the role editor, each once', () => {
    const catalog = permissionCatalog();
    expect(catalog).toHaveLength(27);
    expect(new Set(catalog.map((item) => item.key)).size).toBe(27);
    expect([...catalog.map((item) => item.key)].sort()).toEqual(
      [...ALL_PERMISSIONS].sort(),
    );
  });

  it('names no rate: every employee has their own percent', () => {
    const earnings = permissionCatalog().find(
      (item) => item.key === Permission.WaiterEarnings,
    );
    expect(earnings?.label).toBe('Отображение заработка официанта');
    expect(earnings?.description).not.toMatch(/\d/);
  });

  it('marks exactly the two stand-alone permissions as exclusive', () => {
    expect(
      permissionCatalog()
        .filter((item) => item.exclusive)
        .map((item) => item.key),
    ).toEqual([Permission.StockQuantities, Permission.DashboardOnly]);
  });
});

describe('normalizePermissions', () => {
  it('drops unknown keys and keeps catalog order', () => {
    expect(
      normalizePermissions(['reports.view', 'not.a.permission', 'pos.access']),
    ).toEqual([Permission.PosAccess, Permission.ReportsView]);
  });

  it('grants «Столы» to any order permission', () => {
    expect(normalizePermissions([Permission.OrdersPay])).toEqual([
      Permission.PosAccess,
      Permission.OrdersPay,
    ]);
    expect(normalizePermissions([Permission.TablesUnlock])).toContain(
      Permission.PosAccess,
    );
  });

  it('lets an exclusive permission stand alone', () => {
    expect(
      normalizePermissions([Permission.ReportsView, Permission.DashboardOnly]),
    ).toEqual([Permission.DashboardOnly]);
    expect(normalizePermissions([Permission.StockQuantities])).toEqual([
      Permission.StockQuantities,
    ]);
  });

  it('keeps every combinable permission intact', () => {
    expect(normalizePermissions(REGULAR_PERMISSIONS)).toEqual(
      REGULAR_PERMISSIONS,
    );
  });
});
