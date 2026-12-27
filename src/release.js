// Does the version the bug was reported on already contain the earlier fix?
//   returned: yes, so the fix did not hold (a true regression)
//   upgrade:  no, the reporter is on an older version and may only need to upgrade
//   unknown:  versions are missing or cannot be compared
function semver(name) {
  const m = /^v?(\d+)\.(\d+)(?:\.(\d+))?$/.exec(String(name || '').trim());
  return m ? { branch: Number(m[1]) * 10000 + Number(m[2]), patch: Number(m[3] || 0) } : null;
}

function holdsFix(affected, fixVersions) {
  if (fixVersions.some((v) => v.name === affected.name)) return true;
  const a = semver(affected.name);
  const fixed = fixVersions.map((v) => semver(v.name)).filter(Boolean);
  if (a && fixed.length) {
    const same = fixed.filter((v) => v.branch === a.branch);
    if (same.length) return a.patch >= Math.min(...same.map((v) => v.patch));
    if (a.branch > Math.max(...fixed.map((v) => v.branch))) return true;
    if (a.branch < Math.min(...fixed.map((v) => v.branch))) return false;
    return null;
  }
  const dates = fixVersions.map((v) => v.releaseDate).filter(Boolean).sort();
  if (!a && affected.releaseDate && dates.length) return affected.releaseDate >= dates[0];
  return null;
}

// On the reporter's own branch if there is a fix there, otherwise the lowest release that has it.
function upgradeTarget(affected, fixVersions) {
  const a = semver(affected.name);
  const ranked = fixVersions.filter((v) => semver(v.name)).sort((x, y) => semver(x.name).branch - semver(y.name).branch || semver(x.name).patch - semver(y.name).patch);
  const own = a && ranked.find((v) => semver(v.name).branch === a.branch);
  return (own || ranked[0] || fixVersions[0]).name;
}

export function releaseCheck(affects = [], fix = null) {
  const fixVersions = (fix && fix.versions) || [];
  if (!affects.length || !fixVersions.length) return { status: 'unknown' };
  const results = affects.map((v) => ({ v, holds: holdsFix(v, fixVersions) }));
  const back = results.find((r) => r.holds === true);
  if (back) return { status: 'returned', affected: back.v.name };
  if (results.every((r) => r.holds === false)) return { status: 'upgrade', affected: results[0].v.name, target: upgradeTarget(results[0].v, fixVersions) };
  return { status: 'unknown' };
}

export function releaseText(r) {
  if (!r.original || !r.release) return null;
  if (r.release.status === 'returned') return `Reported on ${r.release.affected}, which already contains that fix, so the fix may not have held.`;
  if (r.release.status === 'upgrade') return `Reported on ${r.release.affected}, which does not contain that fix. Upgrading to ${r.release.target} may be all that is needed.`;
  if (r.release.status === 'unknown') return 'The versions on these two bugs cannot be compared, so check whether this release has the fix.';
  return null;
}
