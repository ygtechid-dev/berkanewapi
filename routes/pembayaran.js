const express = require('express');
const router = express.Router();
const supabase = require('../config/supabase');

// GET all payments
router.get('/', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('pembayaran_cicilan')
      .select(`
        *,
        cicilan:cicilan_id (
          id_niagaku,
          nama_barang,
          nasabah:nasabah_id (nama_lengkap)
        )
      `)
      .order('tanggal_bayar', { ascending: false });

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    res.json({ data });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET payments by cicilan ID
router.get('/cicilan/:cicilan_id', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('pembayaran_cicilan')
      .select('*')
      .eq('cicilan_id', req.params.cicilan_id)
      .order('cicilan_ke', { ascending: true });

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    res.json({ data });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST create payment
router.post('/', async (req, res) => {
  try {
    const { cicilan_id, jumlah_bayar, metode_bayar, keterangan, denda = 0 } = req.body;

    // Validasi required fields
    if (!cicilan_id || !jumlah_bayar || !metode_bayar) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    // Get cicilan details
    const { data: cicilan, error: cicilanError } = await supabase
      .from('cicilan')
      .select('*')
      .eq('id', cicilan_id)
      .single();

    if (cicilanError || !cicilan) {
      return res.status(404).json({ error: 'Cicilan not found' });
    }

    if (cicilan.sisa_cicilan <= 0) {
      return res.status(400).json({ error: 'Cicilan sudah lunas' });
    }

    // Calculate next cicilan_ke
    const { data: lastPayment } = await supabase
      .from('pembayaran_cicilan')
      .select('cicilan_ke')
      .eq('cicilan_id', cicilan_id)
      .order('cicilan_ke', { ascending: false })
      .limit(1);

    const nextCicilanKe = lastPayment && lastPayment.length > 0 ? lastPayment[0].cicilan_ke + 1 : 1;

    // Insert payment
    const pembayaranData = {
      cicilan_id,
      cicilan_ke: nextCicilanKe,
      tanggal_bayar: new Date().toISOString().split('T')[0],
      jumlah_bayar,
      denda,
      total_bayar: jumlah_bayar + denda,
      metode_bayar,
      keterangan
    };

    const { data: payment, error: paymentError } = await supabase
      .from('pembayaran_cicilan')
      .insert(pembayaranData)
      .select()
      .single();

    if (paymentError) {
      return res.status(400).json({ error: paymentError.message });
    }

    // Update cicilan
    const updatedCicilan = {
      pembayaran_diterima: cicilan.pembayaran_diterima + jumlah_bayar,
      sisa_cicilan: cicilan.sisa_cicilan - 1,
      sisa_biaya_cicilan: cicilan.sisa_biaya_cicilan - jumlah_bayar,
      terbayar_hingga: nextCicilanKe,
      tanggal_bayar: new Date().toISOString().split('T')[0]
    };

    // Calculate next due date if not fully paid
    if (updatedCicilan.sisa_cicilan > 0) {
      const nextDueDate = new Date();
      nextDueDate.setMonth(nextDueDate.getMonth() + 1);
      updatedCicilan.jatuh_tempo_selanjutnya = nextDueDate.toISOString().split('T')[0];
    }

    await supabase
      .from('cicilan')
      .update(updatedCicilan)
      .eq('id', cicilan_id);

    res.status(201).json({ 
      data: payment,
      message: 'Pembayaran berhasil dicatat',
      cicilan_status: updatedCicilan.sisa_cicilan === 0 ? 'LUNAS' : 'ACTIVE'
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;