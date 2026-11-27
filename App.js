import React, { useState, useEffect, useMemo } from 'react';
import {
  View, Text, TextInput, ScrollView, TouchableOpacity,
  StyleSheet, SafeAreaView, Alert, Platform, StatusBar,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY_REC = 'macdata_records_v2';
const KEY_CUSTOM = 'macdata_custom_v2';

// Satuan yang bisa dipilih untuk kolom tambahan
const UNIT_LIST = ['Nm3/h', 'Nm3', '%', '°C', 'kg/cm2', 'Amps', 'rpm'];

// ---------- Susunan form ----------
// Tiap baris: label + satu atau dua kotak isian (nilai utama, lalu nilai dalam kurung)
const SECTIONS = [
  { title: 'Chiller', rows: [
    { label: 'TIC-8455', inputs: [{ k: 'tic8455', u: '°C' }] },
    { label: 'PIC-8498', inputs: [{ k: 'pic8498', u: 'kg/cm2' }] },
    { label: 'IIC-8487', inputs: [{ k: 'iic8487', u: 'Amps' }, { k: 'iic8487p', u: '%' }] },
  ]},
  { title: 'TSA', rows: [
    { label: 'Flow regen', inputs: [{ k: 'tsaFlow', u: 'Nm3' }] },
    { label: 'TIC-1860', inputs: [{ k: 'tic1860', u: '°C' }] },
  ]},
  { title: 'Coldbox', calcs: ['linReflux', 'sideArm'], rows: [
    { label: 'PIC-2017', inputs: [{ k: 'pic2017', u: 'kg/cm2' }] },
    { label: 'LI-2108', inputs: [{ k: 'li2108', u: '%' }] },
    { label: 'FIC-2102', inputs: [{ k: 'fic2102', u: 'Nm3/h' }, { k: 'fic2102p', u: '%' }] },
    { label: 'LPB', inputs: [{ k: 'lpb', u: 'Nm3/h' }, { k: 'lpbp', u: '%' }] },
    { label: 'Gox To Waste', inputs: [{ k: 'goxp', u: '%' }, { k: 'goxf', u: 'Nm3/h' }] },
    { label: 'Side arm flow', inputs: [{ k: 'sideArm', u: 'Nm3/h' }] },
    { label: 'Mid Point', inputs: [{ k: 'midPoint', u: '%' }] },
  ]},
  { title: 'Argon', calcs: ['carRec'], rows: [
    { label: 'Crude Argon', inputs: [{ k: 'crudeAr', u: 'Nm3/h' }, { k: 'crudeArp', u: '%' }] },
    { label: 'PIC-4009-1', inputs: [{ k: 'pic40091', u: 'kg/cm2' }] },
    { label: 'FIC-4600', inputs: [{ k: 'fic4600', u: 'Nm3/h' }, { k: 'fic4600p', u: '%' }] },
    { label: 'LIC-4012', inputs: [{ k: 'lic4012', u: '%' }] },
  ]},
  { title: 'RNC', rows: [
    { label: 'FIC-3020-1', inputs: [{ k: 'fic30201', u: 'Nm3/h' }, { k: 'fic30201p', u: '%' }] },
    { label: 'FI-3220', inputs: [{ k: 'fi3220', u: 'Nm3/h' }] },
    { label: 'PI-3220', inputs: [{ k: 'pi3220', u: 'kg/cm2' }] },
  ]},
  { title: 'Compander', rows: [
    { label: 'SI-3608 Warm Speed', inputs: [{ k: 'si3608', u: 'rpm' }] },
    { label: 'SI-3606 Cold Speed', inputs: [{ k: 'si3606', u: 'rpm' }] },
    { label: 'TIC-2503', inputs: [{ k: 'tic2503p', u: '%' }, { k: 'tic2503c', u: '°C' }] },
    { label: 'PIC-3417', inputs: [{ k: 'pic3417', u: 'kg/cm2' }] },
    { label: 'PI-3707 Warm', inputs: [{ k: 'pi3707', u: 'kg/cm2' }] },
    { label: 'PI-3703 Cold', inputs: [{ k: 'pi3703', u: 'kg/cm2' }] },
  ]},
  { title: 'CW', rows: [
    { label: 'CW temp', inputs: [{ k: 'cwTemp', u: '°C' }] },
  ]},
];

// ---------- Hitungan otomatis ----------
const toNum = (x) => {
  const n = parseFloat(String(x ?? '').replace(',', '.'));
  return isNaN(n) ? null : n;
};
const ratio = (a, m, d) => {
  const x = toNum(a);
  if (x === null || !m) return null;
  return (x / m).toFixed(d);
};
const CALCS = {
  linReflux: {
    label: 'Ratio LIN reflux (FIC-2102 : MAC flow)',
    f: (v, m) => ratio(v.fic2102, m, 3),
  },
  sideArm: {
    label: 'Ratio side arm (Side arm : MAC flow)',
    f: (v, m) => ratio(v.sideArm, m, 3),
  },
  carRec: {
    label: 'CAR Recovery (Crude Argon : MAC Flow x 0.934%)',
    unit: '%',
    f: (v, m) => {
      const x = toNum(v.crudeAr);
      if (x === null || !m) return null;
      return ((x / (m * 0.00934)) * 100).toFixed(1);
    },
  },
};

// ---------- Waktu / format ----------
const BULAN = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const nowString = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getHours())}.${p(d.getMinutes())}, ${d.getDate()} ${BULAN[d.getMonth()]} ${d.getFullYear()}`;
};
const fmt = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const onlyDigits = (t) => t.replace(/[^0-9]/g, '');

// ---------- Susun teks catatan ----------
const rowText = (row, v) => {
  const parts = row.inputs.filter((i) => v[i.k]).map((i) => `${v[i.k]} ${i.u}`);
  if (parts.length === 0) return null;
  const val = parts.length > 1 ? `${parts[0]} (${parts.slice(1).join(', ')})` : parts[0];
  return `${row.label}: ${val}`;
};

const buildGroups = (r) => {
  const groups = [];
  SECTIONS.forEach((sec) => {
    const lines = sec.rows.map((row) => rowText(row, r.v)).filter(Boolean);
    (sec.calcs || []).forEach((c) => {
      const val = CALCS[c].f(r.v, r.mac);
      if (val !== null) lines.push(`${CALCS[c].label}: ${val}${CALCS[c].unit ? ' ' + CALCS[c].unit : ''}`);
    });
    if (lines.length) groups.push({ title: sec.title, lines });
  });
  if (r.custom && r.custom.length) {
    groups.push({
      title: 'Tambahan',
      lines: r.custom.map((c) => `${c.label}: ${c.v}${c.unit ? ' ' + c.unit : ''}`),
    });
  }
  return groups;
};

const recordText = (r) =>
  `*MAC Flow ${fmt(r.mac)} Nm3*\n${r.time}\n` +
  buildGroups(r).map((g) => `\n*${g.title}*\n${g.lines.join('\n')}`).join('\n');

export default function App() {
  const [records, setRecords] = useState([]);
  const [customs, setCustoms] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [tab, setTab] = useState('input');

  const [mac, setMac] = useState('');
  const [vals, setVals] = useState({});
  const [cvals, setCvals] = useState({});
  const [time, setTime] = useState(nowString());
  const [editingId, setEditingId] = useState(null);

  const [searchMac, setSearchMac] = useState('');
  const [dateQ, setDateQ] = useState('');
  const [tol, setTol] = useState('500');

  const [newLabel, setNewLabel] = useState('');
  const [newUnit, setNewUnit] = useState('°C');

  // Muat data tersimpan
  useEffect(() => {
    (async () => {
      try {
        const r = await AsyncStorage.getItem(KEY_REC);
        if (r) setRecords(JSON.parse(r));
        const c = await AsyncStorage.getItem(KEY_CUSTOM);
        if (c) setCustoms(JSON.parse(c));
      } catch (e) {}
      setLoaded(true);
    })();
  }, []);

  // Simpan otomatis
  useEffect(() => {
    if (!loaded) return;
    AsyncStorage.setItem(KEY_REC, JSON.stringify(records)).catch(() => {});
  }, [records, loaded]);
  useEffect(() => {
    if (!loaded) return;
    AsyncStorage.setItem(KEY_CUSTOM, JSON.stringify(customs)).catch(() => {});
  }, [customs, loaded]);

  const tolNum = toNum(tol) ?? 0;
  const macNum = parseInt(mac, 10);

  const setVal = (k) => (t) => setVals((p) => ({ ...p, [k]: t }));

  // Catatan dengan MAC Flow mirip (muncul saat mengetik di tab Input)
  const nearby = useMemo(() => {
    if (isNaN(macNum)) return [];
    return records
      .filter((r) => r.id !== editingId && Math.abs(r.mac - macNum) <= tolNum)
      .sort((a, b) => Math.abs(a.mac - macNum) - Math.abs(b.mac - macNum))
      .slice(0, 3);
  }, [macNum, records, editingId, tolNum]);

  const resetForm = () => {
    setMac('');
    setVals({});
    setCvals({});
    setTime(nowString());
    setEditingId(null);
  };

  const save = () => {
    const m = parseInt(mac, 10);
    if (isNaN(m)) {
      Alert.alert('Belum lengkap', 'Isi MAC Flow dulu.');
      return;
    }
    const v = {};
    Object.keys(vals).forEach((k) => {
      const t = String(vals[k]).trim();
      if (t !== '') v[k] = t;
    });
    const custom = customs
      .filter((c) => String(cvals[c.id] ?? '').trim() !== '')
      .map((c) => ({ id: c.id, label: c.label, unit: c.unit, v: String(cvals[c.id]).trim() }));
    if (Object.keys(v).length === 0 && custom.length === 0) {
      Alert.alert('Belum lengkap', 'Isi minimal satu parameter.');
      return;
    }
    const t = time.trim() || nowString();
    if (editingId) {
      setRecords((prev) => prev.map((r) => (r.id === editingId ? { ...r, mac: m, time: t, v, custom } : r)));
    } else {
      const rec = { id: String(Date.now()), ts: Date.now(), time: t, mac: m, v, custom };
      setRecords((prev) => [rec, ...prev]);
    }
    resetForm();
    Alert.alert('Tersimpan', 'Data sudah disimpan.');
  };

  const startEdit = (r) => {
    const cv = {};
    (r.custom || []).forEach((c) => { cv[c.id] = c.v; });
    setMac(String(r.mac));
    setVals({ ...r.v });
    setCvals(cv);
    setTime(r.time);
    setEditingId(r.id);
    setTab('input');
  };

  const removeRecord = (r) => {
    Alert.alert('Hapus catatan?', `MAC Flow ${fmt(r.mac)} Nm3\n${r.time}`, [
      { text: 'Batal', style: 'cancel' },
      { text: 'Hapus', style: 'destructive', onPress: () => setRecords((p) => p.filter((x) => x.id !== r.id)) },
    ]);
  };

  const copyRecord = async (r) => {
    await Clipboard.setStringAsync(recordText(r));
    Alert.alert('Tersalin', 'Catatan sudah disalin.');
  };

  const addCustom = () => {
    const label = newLabel.trim();
    if (!label) {
      Alert.alert('Nama kosong', 'Isi nama kolom dulu.');
      return;
    }
    setCustoms((p) => [...p, { id: 'c' + Date.now(), label, unit: newUnit }]);
    setNewLabel('');
  };

  const removeCustom = (c) => {
    Alert.alert('Hapus kolom?', `${c.label} (${c.unit})\nNilai di catatan lama tetap tersimpan.`, [
      { text: 'Batal', style: 'cancel' },
      { text: 'Hapus', style: 'destructive', onPress: () => setCustoms((x) => x.filter((i) => i.id !== c.id)) },
    ]);
  };

  // ---------- Kartu catatan ----------
  const renderRecord = (r, showDiff, refMac) => (
    <View key={r.id} style={s.recCard}>
      <Text style={s.recTitle}>MAC Flow {fmt(r.mac)} Nm3</Text>
      <Text style={s.recTime}>
        {r.time}
        {showDiff ? `  ·  selisih ${fmt(Math.abs(r.mac - refMac))} Nm3` : ''}
      </Text>
      {buildGroups(r).map((g) => (
        <View key={g.title} style={{ marginTop: 6 }}>
          <Text style={s.recSec}>{g.title}</Text>
          {g.lines.map((l, i) => (
            <Text key={i} style={s.recLine}>{l}</Text>
          ))}
        </View>
      ))}
      <View style={s.recBtns}>
        <TouchableOpacity style={s.btnSmall} onPress={() => copyRecord(r)}>
          <Text style={s.btnSmallText}>Salin</Text>
        </TouchableOpacity>
        <TouchableOpacity style={s.btnSmall} onPress={() => startEdit(r)}>
          <Text style={s.btnSmallText}>Edit</Text>
        </TouchableOpacity>
        <TouchableOpacity style={s.btnDanger} onPress={() => removeRecord(r)}>
          <Text style={s.btnDangerText}>Hapus</Text>
        </TouchableOpacity>
      </View>
    </View>
  );

  // ---------- Isi tab Data ----------
  const renderData = () => {
    const q = dateQ.trim().toLowerCase();
    const base = q ? records.filter((r) => r.time.toLowerCase().includes(q)) : records;
    const sm = parseInt(searchMac, 10);

    if (!isNaN(sm)) {
      const found = base
        .filter((r) => Math.abs(r.mac - sm) <= tolNum)
        .sort((a, b) => Math.abs(a.mac - sm) - Math.abs(b.mac - sm));
      return found.length === 0 ? (
        <Text style={s.empty}>Tidak ada catatan di sekitar MAC Flow {fmt(sm)} Nm3 (±{fmt(tolNum)}).</Text>
      ) : (
        found.map((r) => renderRecord(r, true, sm))
      );
    }

    if (base.length === 0) return <Text style={s.empty}>Belum ada catatan.</Text>;
    const groups = {};
    base.forEach((r) => {
      (groups[r.mac] = groups[r.mac] || []).push(r);
    });
    return Object.keys(groups)
      .map(Number)
      .sort((a, b) => a - b)
      .map((m) => (
        <View key={m}>
          <Text style={s.groupTitle}>
            MAC Flow {fmt(m)} Nm3 ({groups[m].length} catatan)
          </Text>
          {groups[m].map((r) => renderRecord(r, false, 0))}
        </View>
      ));
  };

  return (
    <SafeAreaView style={s.safe}>
      <ScrollView contentContainerStyle={s.scroll} keyboardShouldPersistTaps="handled">
        <Text style={s.h1}>LogBook</Text>

        <View style={s.chipWrap}>
          {[['input', 'Input'], ['data', 'Data'], ['kolom', 'Kolom']].map(([val, lbl]) => {
            const aktif = tab === val;
            return (
              <TouchableOpacity key={val} style={[s.chip, aktif && s.chipActive]} onPress={() => setTab(val)}>
                <Text style={[s.chipText, aktif && s.chipTextActive]}>{lbl}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* ================= INPUT ================= */}
        {tab === 'input' && (
          <>
            <View style={s.card}>
              <Text style={s.h2}>{editingId ? 'Edit catatan' : 'Catatan baru'}</Text>

              <Text style={s.label}>Tanggal & jam</Text>
              <TextInput style={s.input} value={time} onChangeText={setTime} />
              <TouchableOpacity style={[s.btnSmall, { alignSelf: 'flex-start', marginTop: 6 }]} onPress={() => setTime(nowString())}>
                <Text style={s.btnSmallText}>Set waktu sekarang</Text>
              </TouchableOpacity>

              <Text style={[s.label, { marginTop: 12 }]}>MAC Flow (Nm3), angka saja tanpa titik</Text>
              <TextInput
                style={s.input}
                value={mac}
                onChangeText={(t) => setMac(onlyDigits(t))}
                keyboardType="numeric"
                placeholder="mis. 32300"
              />
              {!isNaN(macNum) && <Text style={s.total}>= {fmt(macNum)} Nm3</Text>}

              {nearby.length > 0 && (
                <View style={s.hintBox}>
                  <Text style={s.hintTitle}>Pernah tercatat di MAC Flow mirip (±{fmt(tolNum)} Nm3):</Text>
                  {nearby.map((r) => (
                    <Text key={r.id} style={s.hintLine}>• {fmt(r.mac)} Nm3, {r.time}</Text>
                  ))}
                  <TouchableOpacity
                    style={[s.btnSmall, { alignSelf: 'flex-start', marginTop: 6 }]}
                    onPress={() => { setSearchMac(String(macNum)); setTab('data'); }}
                  >
                    <Text style={s.btnSmallText}>Lihat detailnya</Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>

            {SECTIONS.map((sec) => (
              <View key={sec.title} style={s.card}>
                <Text style={s.h2}>{sec.title}</Text>
                {sec.rows.map((row) => (
                  <View key={row.label} style={s.row}>
                    <Text style={s.label}>{row.label}</Text>
                    <View style={s.inRow}>
                      {row.inputs.map((inp, idx) => (
                        <View key={inp.k} style={[s.inWrap, idx > 0 && { marginLeft: 8 }]}>
                          <TextInput
                            style={s.input}
                            value={vals[inp.k] ?? ''}
                            onChangeText={setVal(inp.k)}
                            keyboardType="numeric"
                          />
                          <Text style={s.unit}>{inp.u}</Text>
                        </View>
                      ))}
                    </View>
                  </View>
                ))}
                {(sec.calcs || []).map((c) => {
                  const val = CALCS[c].f(vals, macNum);
                  return (
                    <Text key={c} style={s.total}>
                      {CALCS[c].label}: {val === null ? '-' : val + (CALCS[c].unit ? ' ' + CALCS[c].unit : '')}
                    </Text>
                  );
                })}
              </View>
            ))}

            <View style={s.card}>
              <Text style={s.h2}>Tambahan</Text>
              {customs.length === 0 ? (
                <Text style={s.label}>Belum ada kolom tambahan. Tambahkan lewat tab Kolom.</Text>
              ) : (
                customs.map((c) => (
                  <View key={c.id} style={s.row}>
                    <Text style={s.label}>{c.label}</Text>
                    <View style={s.inRow}>
                      <View style={s.inWrap}>
                        <TextInput
                          style={s.input}
                          value={cvals[c.id] ?? ''}
                          onChangeText={(t) => setCvals((p) => ({ ...p, [c.id]: t }))}
                          keyboardType="numeric"
                        />
                        <Text style={s.unit}>{c.unit}</Text>
                      </View>
                    </View>
                  </View>
                ))
              )}
            </View>

            <TouchableOpacity style={s.btn} onPress={save}>
              <Text style={s.btnText}>{editingId ? 'SIMPAN PERUBAHAN' : 'SIMPAN'}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[s.btnSmall, { marginTop: 10, alignSelf: 'center' }]} onPress={resetForm}>
              <Text style={s.btnSmallText}>{editingId ? 'Batal edit' : 'Kosongkan form'}</Text>
            </TouchableOpacity>
          </>
        )}

        {/* ================= DATA ================= */}
        {tab === 'data' && (
          <>
            <View style={s.card}>
              <Text style={s.h2}>Cari catatan</Text>
              <Text style={s.label}>MAC Flow (Nm3), kosongkan untuk lihat semua</Text>
              <TextInput
                style={s.input}
                value={searchMac}
                onChangeText={(t) => setSearchMac(onlyDigits(t))}
                keyboardType="numeric"
                placeholder="mis. 32300"
              />
              <Text style={[s.label, { marginTop: 8 }]}>Toleransi ± (Nm3)</Text>
              <TextInput
                style={s.input}
                value={tol}
                onChangeText={(t) => setTol(onlyDigits(t))}
                keyboardType="numeric"
              />
              <Text style={[s.label, { marginTop: 8 }]}>Filter tanggal (opsional)</Text>
              <TextInput
                style={s.input}
                value={dateQ}
                onChangeText={setDateQ}
                placeholder="mis. 23 Nov atau Nov 2026"
                autoCapitalize="none"
              />
            </View>
            {renderData()}
          </>
        )}

        {/* ================= KOLOM ================= */}
        {tab === 'kolom' && (
          <>
            <View style={s.card}>
              <Text style={s.h2}>Kolom tambahan</Text>
              {customs.length === 0 && <Text style={s.label}>Belum ada.</Text>}
              {customs.map((c) => (
                <View key={c.id} style={s.paramRow}>
                  <Text style={s.paramText}>{c.label} ({c.unit})</Text>
                  <TouchableOpacity style={s.btnDanger} onPress={() => removeCustom(c)}>
                    <Text style={s.btnDangerText}>Hapus</Text>
                  </TouchableOpacity>
                </View>
              ))}
            </View>

            <View style={s.card}>
              <Text style={s.h2}>Tambah kolom</Text>
              <Text style={s.label}>Nama kolom</Text>
              <TextInput
                style={s.input}
                value={newLabel}
                onChangeText={setNewLabel}
                placeholder="mis. PIC-1234"
                autoCapitalize="none"
              />
              <Text style={[s.label, { marginTop: 8 }]}>Satuan</Text>
              <View style={s.chipWrap}>
                {UNIT_LIST.map((u) => {
                  const aktif = newUnit === u;
                  return (
                    <TouchableOpacity key={u} style={[s.chip, aktif && s.chipActive]} onPress={() => setNewUnit(u)}>
                      <Text style={[s.chipText, aktif && s.chipTextActive]}>{u}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              <TouchableOpacity style={[s.btn, { marginTop: 6 }]} onPress={addCustom}>
                <Text style={s.btnText}>TAMBAH KOLOM</Text>
              </TouchableOpacity>
            </View>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#f2f4f7', paddingTop: Platform.OS === 'android' ? StatusBar.currentHeight : 0 },
  scroll: { padding: 14, paddingBottom: 60 },
  h1: { fontSize: 22, fontWeight: '700', marginBottom: 12, color: '#12263f' },
  h2: { fontSize: 16, fontWeight: '700', marginBottom: 8, color: '#12263f' },
  card: { backgroundColor: '#fff', borderRadius: 12, padding: 12, marginBottom: 12, elevation: 1 },
  row: { marginBottom: 10 },
  label: { fontSize: 12, color: '#5b6b7e', marginBottom: 2 },
  input: { borderWidth: 1, borderColor: '#d5dbe3', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: 15, backgroundColor: '#fafbfc' },
  inRow: { flexDirection: 'row' },
  inWrap: { flex: 1 },
  unit: { fontSize: 11, color: '#8a97a8', marginTop: 2, marginLeft: 2 },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', marginBottom: 6 },
  chip: { borderWidth: 1, borderColor: '#1a73e8', borderRadius: 8, paddingVertical: 8, paddingHorizontal: 14, marginRight: 8, marginBottom: 6, backgroundColor: '#fff' },
  chipActive: { backgroundColor: '#1a73e8' },
  chipText: { color: '#1a73e8', fontWeight: '600', fontSize: 14 },
  chipTextActive: { color: '#fff' },
  total: { marginTop: 4, fontWeight: '600', color: '#1b6e3c' },
  hintBox: { marginTop: 10, backgroundColor: '#eaf6ee', borderRadius: 8, padding: 10 },
  hintTitle: { fontWeight: '700', color: '#1b6e3c', marginBottom: 4, fontSize: 12 },
  hintLine: { color: '#222', fontSize: 12, marginBottom: 2 },
  btn: { backgroundColor: '#1a73e8', paddingVertical: 14, borderRadius: 10, alignItems: 'center' },
  btnText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  btnSmall: { backgroundColor: '#e8f0fe', paddingVertical: 8, paddingHorizontal: 12, borderRadius: 8, marginRight: 8 },
  btnSmallText: { color: '#1a73e8', fontWeight: '600' },
  btnDanger: { backgroundColor: '#fdecea', paddingVertical: 8, paddingHorizontal: 12, borderRadius: 8 },
  btnDangerText: { color: '#c62828', fontWeight: '600' },
  groupTitle: { fontSize: 16, fontWeight: '700', color: '#12263f', marginTop: 6, marginBottom: 6 },
  recCard: { backgroundColor: '#fff', borderRadius: 12, padding: 12, marginBottom: 10, elevation: 1 },
  recTitle: { fontSize: 15, fontWeight: '700', color: '#12263f' },
  recTime: { fontSize: 12, color: '#5b6b7e', marginBottom: 2 },
  recSec: { fontSize: 13, fontWeight: '700', color: '#1a73e8', marginBottom: 1 },
  recLine: { fontSize: 13, color: '#333', marginBottom: 1 },
  recBtns: { flexDirection: 'row', marginTop: 10 },
  empty: { color: '#5b6b7e', textAlign: 'center', marginTop: 20 },
  paramRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: '#eef1f5' },
  paramText: { fontSize: 14, color: '#222', flex: 1, marginRight: 8 },
});
