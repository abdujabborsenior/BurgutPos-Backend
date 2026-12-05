import {
  ALL_PERMISSIONS,
  normalizePermissions,
  Permission,
  permissionCatalog,
  REGULAR_PERMISSIONS,
} from './permissions';

describe('permission catalog', () => {
  it('has the 27 switches of the role editor, each once', () => {
    const catalog = permissionCatalog(6);
    expect(catalog).toHaveLength(27);
    expect(new Set(catalog.map((item) => item.key)).size).toBe(27);
    expect([...catalog.map((item) => item.key)].sort()).toEqual(
      [...ALL_PERMISSIONS].sort(),
    );
  });

  it('fills the waiter commission into its texts', () => {
    const earnings = permissionCatalog(6.5).find(
      (item) => item.key === Permission.WaiterEarnings,
    );
    expect(earnings?.label).toBe('Отображение заработка официанта (6,5%)');
    expect(earnings?.description).toContain('6,5% от продаж');
  });

  it('marks exactly the two stand-alone permissions as exclusive', () => {
    expect(
      permissionCatalog(6)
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
