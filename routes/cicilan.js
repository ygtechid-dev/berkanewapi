const express = require('express');
const router = express.Router();
const supabase = require('../config/supabase');

// GET all cicilan with pagination and filters
router.get('/', async (req, res) => {
  try {
    const { 
      page = 1, 
      limit = 10, 
      id_member = '', 
      status = '', 
      search = '' 
    } = req.query;
    
    const offset = (page - 1) * limit;

    let query = supabase
      .from('cicilan')
      .select(`
        *,
        project_barang:project_id (kode_project, nama_barang, harga_barang)
      `, { count: 'exact' });

    // Filter by id_member
    if (id_member) {
      query = query.eq('id_member', id_member);
    }

    // Filter by status (based on remaining amount)
    if (status) {
      if (status === 'active') {
        query = query.gt('sisa_biaya_cicilan', 0);
      } else if (status === 'completed') {
        query = query.lte('sisa_biaya_cicilan', 0);
      }
    }

    // Search by nama_barang or nama
    if (search) {
      query = query.or(`nama_barang.ilike.%${search}%,nama.ilike.%${search}%,id_niagaku.ilike.%${search}%`);
    }

    const { data, error, count } = await query
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    res.json({ 
      data,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total: count,
        pages: Math.ceil(count / limit)
      }
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET cicilan by ID with detailed info
router.get('/:id', async (req, res) => {
  try {
    const { data: cicilan, error } = await supabase
      .from('cicilan')
      .select(`
        *,
        project_barang:project_id (*)
      `)
      .eq('id', req.params.id)
      .single();

    if (error || !cicilan) {
      return res.status(404).json({ error: 'Cicilan not found' });
    }

    // Get payment history for this cicilan
    const { data: payments, error: paymentsError } = await supabase
      .from('pembayaran_cicilan')
      .select('*')
      .eq('cicilan_id', req.params.id)
      .order('tanggal_bayar', { ascending: false });

    if (paymentsError) {
      console.error('Error fetching payments:', paymentsError);
    }

    // Calculate payment schedule
    const monthlyPayment = cicilan.biaya_cicilan || 0;
    const totalPayments = cicilan.waktu_cicilan || 12;
    const startDate = new Date(cicilan.tanggal_cicilan_ke_1 || cicilan.tanggal_pengajuan);
    
    const paymentSchedule = [];
    for (let i = 0; i < totalPayments; i++) {
      const dueDate = new Date(startDate);
      dueDate.setMonth(startDate.getMonth() + i);
      
      const payment = payments?.find(p => {
        const paymentDate = new Date(p.tanggal_bayar);
        return paymentDate.getMonth() === dueDate.getMonth() && 
               paymentDate.getFullYear() === dueDate.getFullYear();
      });
      
      paymentSchedule.push({
        installment_number: i + 1,
        due_date: dueDate.toISOString().split('T')[0],
        amount: monthlyPayment,
        status: payment ? 'PAID' : (dueDate < new Date() ? 'OVERDUE' : 'PENDING'),
        paid_date: payment?.tanggal_bayar || null,
        paid_amount: payment?.jumlah_bayar || null,
        payment_id: payment?.id || null
      });
    }

    res.json({ 
      data: {
        cicilan,
        payment_history: payments || [],
        payment_schedule: paymentSchedule,
        summary: {
          total_amount: cicilan.total_harga_barang || 0,
          paid_amount: cicilan.pembayaran_diterima || 0,
          remaining_amount: cicilan.sisa_biaya_cicilan || 0,
          total_installments: totalPayments,
          paid_installments: payments?.length || 0,
          remaining_installments: totalPayments - (payments?.length || 0),
          completion_percentage: Math.round(((cicilan.pembayaran_diterima || 0) / (cicilan.total_harga_barang || 1)) * 100)
        }
      }
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET cicilan by member ID
router.get('/member/:id_member', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('cicilan')
      .select(`
        *,
        project_barang:project_id (kode_project, nama_barang, harga_barang)
      `)
      .eq('id_member', req.params.id_member)
      .order('created_at', { ascending: false });

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    res.json({ data });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST create new cicilan
router.post('/', async (req, res) => {
  try {
    const {
      id_member,
      project_id,
      nama_barang,
      harga_barang,
      uang_muka,
      biaya_cicilan,
      total_harga_barang,
      waktu_cicilan,
      tanggal_jatuhtempo
    } = req.body;

    // Validate required fields
    if (!id_member || !project_id || !nama_barang || !harga_barang || !biaya_cicilan) {
      return res.status(400).json({ 
        error: 'Missing required fields',
        required: ['id_member', 'project_id', 'nama_barang', 'harga_barang', 'biaya_cicilan']
      });
    }

    // Generate ID Niagaku
    const { data: existingCicilan } = await supabase
      .from('cicilan')
      .select('id_niagaku')
      .like('id_niagaku', 'NG%')
      .order('created_at', { ascending: false })
      .limit(1);

    let counter = 1;
    if (existingCicilan && existingCicilan.length > 0) {
      const lastId = existingCicilan[0].id_niagaku;
      const lastNumber = parseInt(lastId.substring(2));
      counter = lastNumber + 1;
    }
    
    const id_niagaku = `NG${counter.toString().padStart(3, '0')}`;

    // Calculate dates
    const today = new Date();
    const firstPaymentDate = new Date(today);
    firstPaymentDate.setMonth(today.getMonth() + 1);
    firstPaymentDate.setDate(tanggal_jatuhtempo || 10);

    const cicilanData = {
      id_member,
      id_niagaku,
      project_id,
      tanggal_pengajuan: today.toISOString().split('T')[0],
      nama_barang,
      harga_barang: parseFloat(harga_barang),
      uang_muka: parseFloat(uang_muka || 0),
      biaya_cicilan: parseFloat(biaya_cicilan),
      total_harga_barang: parseFloat(total_harga_barang || harga_barang),
      waktu_cicilan: parseInt(waktu_cicilan || 12),
      pembayaran_diterima: parseFloat(uang_muka || 0),
      sisa_cicilan: parseInt(waktu_cicilan || 12),
      sisa_biaya_cicilan: parseFloat(total_harga_barang || harga_barang) - parseFloat(uang_muka || 0),
      tanggal_cicilan_ke_1: firstPaymentDate.toISOString().split('T')[0],
      jatuh_tempo_selanjutnya: firstPaymentDate.toISOString().split('T')[0],
      jatuh_tempo_hari: parseInt(tanggal_jatuhtempo || 10),
      terbayar_hingga: 0,
      keterangan_jatuh_tempo: uang_muka > 0 ? 'Uang muka telah diterima, menunggu cicilan pertama' : 'Menunggu pembayaran uang muka',
      plus_minus_bayar: 0,
      tenor_bulan: parseInt(waktu_cicilan || 12),
      bunga_persen: 0,
      biaya_admin: 200000,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    };

    const { data, error } = await supabase
      .from('cicilan')
      .insert(cicilanData)
      .select()
      .single();

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    res.status(201).json({ 
      data,
      message: 'Cicilan created successfully'
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// PUT update cicilan
router.put('/:id', async (req, res) => {
  try {
    const updateData = {
      ...req.body,
      updated_at: new Date().toISOString()
    };

    const { data, error } = await supabase
      .from('cicilan')
      .update(updateData)
      .eq('id', req.params.id)
      .select()
      .single();

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    res.json({ 
      data,
      message: 'Cicilan updated successfully'
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST record payment for cicilan
router.post('/:id/payment', async (req, res) => {
  try {
    const cicilanId = req.params.id;
    const { 
      jumlah_bayar, 
      tanggal_bayar, 
      metode_pembayaran = 'QRIS',
      keterangan = '',
      transaction_id = null
    } = req.body;

    if (!jumlah_bayar) {
      return res.status(400).json({ error: 'jumlah_bayar is required' });
    }

    // Get current cicilan data
    const { data: cicilan, error: cicilanError } = await supabase
      .from('cicilan')
      .select('*')
      .eq('id', cicilanId)
      .single();

    if (cicilanError || !cicilan) {
      return res.status(404).json({ error: 'Cicilan not found' });
    }

    // Create payment record
    const paymentData = {
      cicilan_id: cicilanId,
      id_member: cicilan.id_member,
      nasabah_id: cicilan.nasabah_id,
      jumlah_bayar: parseFloat(jumlah_bayar),
      tanggal_bayar: tanggal_bayar || new Date().toISOString().split('T')[0],
      metode_pembayaran,
      keterangan,
      transaction_id,
      status: 'SUCCESS',
      created_at: new Date().toISOString()
    };

    const { data: payment, error: paymentError } = await supabase
      .from('pembayaran_cicilan')
      .insert(paymentData)
      .select()
      .single();

    if (paymentError) {
      return res.status(400).json({ error: paymentError.message });
    }

    // Update cicilan data
    const newPembayaranDiterima = (cicilan.pembayaran_diterima || 0) + parseFloat(jumlah_bayar);
    const newSisaBiaya = Math.max(0, (cicilan.sisa_biaya_cicilan || 0) - parseFloat(jumlah_bayar));
    const newTerbayarHingga = Math.floor(newPembayaranDiterima / (cicilan.biaya_cicilan || 1));
    const newSisaCicilan = Math.max(0, (cicilan.waktu_cicilan || 0) - newTerbayarHingga);

    // Calculate next due date
    let nextDueDate = null;
    let keteranganJatuhTempo = '';
    
    if (newSisaBiaya > 0 && newSisaCicilan > 0) {
      const firstPaymentDate = new Date(cicilan.tanggal_cicilan_ke_1);
      const nextPaymentDate = new Date(firstPaymentDate);
      nextPaymentDate.setMonth(firstPaymentDate.getMonth() + newTerbayarHingga);
      nextDueDate = nextPaymentDate.toISOString().split('T')[0];
      keteranganJatuhTempo = `Menunggu pembayaran cicilan ke-${newTerbayarHingga + 1}`;
    } else {
      keteranganJatuhTempo = 'Cicilan telah lunas';
    }

    const { data: updatedCicilan, error: updateError } = await supabase
      .from('cicilan')
      .update({
        pembayaran_diterima: newPembayaranDiterima,
        sisa_biaya_cicilan: newSisaBiaya,
        terbayar_hingga: newTerbayarHingga,
        sisa_cicilan: newSisaCicilan,
        jatuh_tempo_selanjutnya: nextDueDate,
        keterangan_jatuh_tempo: keteranganJatuhTempo,
        updated_at: new Date().toISOString()
      })
      .eq('id', cicilanId)
      .select()
      .single();

    if (updateError) {
      return res.status(400).json({ error: updateError.message });
    }

    res.status(201).json({
      data: {
        payment,
        updated_cicilan: updatedCicilan
      },
      message: 'Payment recorded successfully'
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET payment history for specific cicilan
router.get('/:id/payments', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('pembayaran_cicilan')
      .select('*')
      .eq('cicilan_id', req.params.id)
      .order('tanggal_bayar', { ascending: false });

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    res.json({ data });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET cicilan dashboard statistics
router.get('/stats/dashboard', async (req, res) => {
  try {
    // Get total cicilan
    const { count: totalCicilan } = await supabase
      .from('cicilan')
      .select('*', { count: 'exact', head: true });

    // Get active cicilan
    const { count: activeCicilan } = await supabase
      .from('cicilan')
      .select('*', { count: 'exact', head: true })
      .gt('sisa_biaya_cicilan', 0);

    // Get completed cicilan
    const { count: completedCicilan } = await supabase
      .from('cicilan')
      .select('*', { count: 'exact', head: true })
      .lte('sisa_biaya_cicilan', 0);

    // Get total amount statistics
    const { data: amounts } = await supabase
      .from('cicilan')
      .select('total_harga_barang, pembayaran_diterima, sisa_biaya_cicilan');

    const totalAmount = amounts?.reduce((sum, c) => sum + (c.total_harga_barang || 0), 0) || 0;
    const totalPaid = amounts?.reduce((sum, c) => sum + (c.pembayaran_diterima || 0), 0) || 0;
    const totalRemaining = amounts?.reduce((sum, c) => sum + (c.sisa_biaya_cicilan || 0), 0) || 0;

    res.json({
      data: {
        total_cicilan: totalCicilan || 0,
        active_cicilan: activeCicilan || 0,
        completed_cicilan: completedCicilan || 0,
        completion_rate: totalCicilan > 0 ? Math.round((completedCicilan / totalCicilan) * 100) : 0,
        financial_summary: {
          total_amount: totalAmount,
          total_paid: totalPaid,
          total_remaining: totalRemaining,
          collection_rate: totalAmount > 0 ? Math.round((totalPaid / totalAmount) * 100) : 0
        }
      }
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// DELETE cicilan (soft delete by updating status)
router.delete('/:id', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('cicilan')
      .update({ 
        keterangan_jatuh_tempo: 'Cicilan dibatalkan',
        updated_at: new Date().toISOString()
      })
      .eq('id', req.params.id)
      .select()
      .single();

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    res.json({ 
      data,
      message: 'Cicilan cancelled successfully'
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET funding endpoints (existing)
router.get('/funding', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('project_investor_funding')
      .select(`
        *,
        project_barang:project_id (kode_project, nama_barang),
        investor:investor_id (nama_investor)
      `)
      .order('created_at', { ascending: false });

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    res.json({ data });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST create funding (existing)
router.post('/funding', async (req, res) => {
  try {
    const { project_id, investor_id, jumlah_investasi, metode_transfer } = req.body;

    if (!project_id || !investor_id || !jumlah_investasi) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    const { data: project, error: projectError } = await supabase
      .from('project_barang')
      .select('*')
      .eq('id', project_id)
      .single();

    if (projectError || !project) {
      return res.status(404).json({ error: 'Project not found' });
    }

    if (jumlah_investasi < project.min_funding_per_investor) {
      return res.status(400).json({ 
        error: `Minimum investment is ${project.min_funding_per_investor}` 
      });
    }

    const fundingData = {
      project_id,
      investor_id,
      jumlah_investasi,
      metode_transfer: metode_transfer || 'Transfer Bank',
      tanggal_investasi: new Date().toISOString().split('T')[0],
      status_transfer: 'PENDING'
    };

    const { data, error } = await supabase
      .from('project_investor_funding')
      .insert(fundingData)
      .select()
      .single();

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    res.status(201).json({ 
      data,
      message: 'Funding submitted successfully'
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// PUT confirm funding transfer (existing)
router.put('/funding/:id/confirm', async (req, res) => {
  try {
    const { status_transfer } = req.body;

    if (!['CONFIRMED', 'REJECTED'].includes(status_transfer)) {
      return res.status(400).json({ error: 'Invalid status' });
    }

    const { data, error } = await supabase
      .from('project_investor_funding')
      .update({ 
        status_transfer,
        tanggal_transfer: new Date().toISOString().split('T')[0]
      })
      .eq('id', req.params.id)
      .select()
      .single();

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    res.json({ 
      data,
      message: `Funding ${status_transfer.toLowerCase()} successfully`
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;