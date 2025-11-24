const express = require('express');
const router = express.Router();
const supabase = require('../config/supabase');

// GET all pengajuan cicilan (untuk admin management)
router.get('/', async (req, res) => {
  try {
    const { status, search } = req.query;

    let query = supabase
      .from('project_barang')
      .select(`
        *,
        funding:project_investor_funding(
          id,
          jumlah_investasi,
          status_transfer,
          tanggal_investasi,
          investor:investor_id(nama_investor)
        ),
        cicilan:cicilan!cicilan_project_id_fkey(
          id,
          pembayaran_diterima,
          sisa_cicilan,
          sisa_biaya_cicilan,
          tanggal_cicilan_ke_1
        )
      `)
      // Filter hanya project yang memiliki data cicilan (pengajuan cicilan)
      .not('uang_muka', 'is', null)
      .not('durasi_cicilan', 'is', null)
      .not('cicilan_per_bulan', 'is', null)
      .order('created_at', { ascending: false });

    // Filter by status if provided
    if (status && status !== 'all') {
      query = query.eq('status', status);
    }

    // Search functionality
    if (search) {
      query = query.or(`nama_barang.ilike.%${search}%,kode_project.ilike.%${search}%`);
    }

    const { data: projects, error } = await query;

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    // Get all unique member IDs
    const memberIds = [...new Set(projects.map(p => p.id_member).filter(Boolean))];
    
    // Fetch data from both tables
    const [nasabahResult, userInvestorResult] = await Promise.all([
      // Ambil data nasabah berdasarkan id_member
      supabase
        .from('nasabah')
        .select('*')
        .in('id_member', memberIds),
      // Ambil data user_investor berdasarkan user_id yang sama dengan id_member
      supabase
        .from('user_investor')
        .select('*')
        .in('user_id', memberIds)
    ]);

    // Create maps for quick lookup
    const nasabahMap = {};
    const userInvestorMap = {};

    if (nasabahResult.data) {
      nasabahResult.data.forEach(nasabah => {
        nasabahMap[nasabah.id_member] = nasabah;
      });
    }

    if (userInvestorResult.data) {
      userInvestorResult.data.forEach(user => {
        userInvestorMap[user.user_id] = user;
      });
    }

    // Calculate funding status for each project and attach both nasabah and user_investor data
    const projectsWithDetails = projects.map(project => {
      const confirmedFunding = project.funding?.filter(f => f.status_transfer === 'CONFIRMED') || [];
      const totalFunded = confirmedFunding.reduce((sum, f) => sum + f.jumlah_investasi, 0);
      const fundingPercentage = project.target_funding > 0 ? (totalFunded / project.target_funding * 100) : 0;

      return {
        ...project,
        nasabah: nasabahMap[project.id_member] || null,
        user_investor: userInvestorMap[project.id_member] || null,
        total_funded: totalFunded,
        funding_percentage: Math.round(fundingPercentage),
        confirmed_funding_count: confirmedFunding.length,
        has_active_cicilan: project.cicilan && project.cicilan.length > 0
      };
    });

    res.json({
      status: 'success',
      data: projectsWithDetails
    });

  } catch (error) {
    console.error('Error fetching all pengajuan:', error);
    res.status(500).json({ error: error.message });
  }
});

// POST create pengajuan cicilan (membuat project baru)
router.post('/', async (req, res) => {
  try {
    const {
      user_id,
      nama_barang,
      total_harga,
      harga_jual,
      durasi_cicilan,
      uang_muka,
      cicilan_per_bulan,
      tanggal_jatuhtempo
    } = req.body;

    // Validasi input
    if (!user_id || !nama_barang || !total_harga || !uang_muka || !durasi_cicilan) {
      return res.status(400).json({ 
        error: 'Missing required fields',
        required: ['user_id', 'nama_barang', 'total_harga', 'uang_muka', 'durasi_cicilan']
      });
    }

    // Generate kode project unik
    const generateProjectCode = () => {
      const prefix = 'PRJ';
      const timestamp = Date.now().toString().slice(-6);
      const random = Math.floor(Math.random() * 100).toString().padStart(2, '0');
      return `${prefix}${timestamp}${random}`;
    };

    // Hitung target funding (total harga dikurangi uang muka)
    const target_funding = total_harga - uang_muka;

    // Data project baru - SET STATUS KE PENDING untuk review admin
    const projectData = {
      kode_project: generateProjectCode(),
      nama_barang,
      harga_barang: total_harga,
      target_funding,
      min_funding_per_investor: Math.ceil(target_funding * 0.1), // Min 10% dari target
      max_funding_per_investor: Math.ceil(target_funding * 0.5), // Max 50% dari target
      kategori: 'CICILAN', // Kategori untuk pengajuan cicilan
      deskripsi: `Pengajuan cicilan untuk ${nama_barang}`,
      status: 'PENDING', // PENDING untuk review admin
      stok_tersedia: 1, // Default 1 unit
      created_at: new Date().toISOString(),
      
      // Data cicilan untuk referensi
      id_member: user_id,
      uang_muka,
      durasi_cicilan,
      cicilan_per_bulan,
      tanggal_jatuhtempo,
      harga_jual
    };

    // Insert project ke database
    const { data: project, error: projectError } = await supabase
      .from('project_barang')
      .insert(projectData)
      .select()
      .single();

    if (projectError) {
      return res.status(400).json({ error: projectError.message });
    }

    res.status(201).json({
      status: 'success',
      message: 'Pengajuan cicilan berhasil dibuat dan menunggu persetujuan admin',
      data: {
        id: project.id,
        kode_project: project.kode_project,
        nama_barang: project.nama_barang,
        target_funding: project.target_funding,
        status: project.status
      }
    });

  } catch (error) {
    console.error('Error creating pengajuan:', error);
    res.status(500).json({ error: error.message });
  }
});

// PUT update pengajuan status (untuk approve/reject)
router.put('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const updateData = req.body;

    // Add timestamp based on status change
    if (updateData.status === 'OPEN_FUNDING') {
      updateData.approved_at = new Date().toISOString();
    } else if (updateData.status === 'REJECTED') {
      updateData.rejected_at = new Date().toISOString();
    }

    updateData.updated_at = new Date().toISOString();

    const { data: project, error } = await supabase
      .from('project_barang')
      .update(updateData)
      .eq('id', id)
      .select()
      .single();

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    res.json({
      status: 'success',
      message: 'Pengajuan status updated successfully',
      data: project
    });

  } catch (error) {
    console.error('Error updating pengajuan:', error);
    res.status(500).json({ error: error.message });
  }
});

// GET single pengajuan by ID (untuk detail)
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;

    const { data: project, error } = await supabase
      .from('project_barang')
      .select(`
        *,
        funding:project_investor_funding(
          id,
          jumlah_investasi,
          status_transfer,
          tanggal_investasi,
          investor:investor_id(nama_investor)
        ),
        cicilan:cicilan!cicilan_project_id_fkey(
          id,
          pembayaran_diterima,
          sisa_cicilan,
          sisa_biaya_cicilan,
          tanggal_cicilan_ke_1,
          jatuh_tempo_selanjutnya,
          keterangan_jatuh_tempo
        )
      `)
      .eq('id', id)
      .single();

    if (error || !project) {
      return res.status(404).json({ error: 'Pengajuan not found' });
    }

    // Get both nasabah and user_investor data
    const [nasabahResult, userInvestorResult] = await Promise.all([
      supabase
        .from('nasabah')
        .select('*')
        .eq('id', project.id_member)
        .single(),
      supabase
        .from('user_investor')
        .select('*')
        .eq('user_id', project.id_member)
        .single()
    ]);

    const confirmedFunding = project.funding?.filter(f => f.status_transfer === 'CONFIRMED') || [];
    const totalFunded = confirmedFunding.reduce((sum, f) => sum + f.jumlah_investasi, 0);
    const fundingPercentage = project.target_funding > 0 ? (totalFunded / project.target_funding * 100) : 0;

    const projectWithDetails = {
      ...project,
      nasabah: nasabahResult.data || null,
      user_investor: userInvestorResult.data || null,
      total_funded: totalFunded,
      funding_percentage: Math.round(fundingPercentage),
      confirmed_funding_count: confirmedFunding.length,
      has_active_cicilan: project.cicilan && project.cicilan.length > 0
    };

    res.json({
      status: 'success',
      data: projectWithDetails
    });

  } catch (error) {
    console.error('Error fetching pengajuan detail:', error);
    res.status(500).json({ error: error.message });
  }
});

// POST check and process funding completion
router.post('/check-funding/:project_id', async (req, res) => {
  try {
    const { project_id } = req.params;

    // Get project details
    const { data: project, error: projectError } = await supabase
      .from('project_barang')
      .select('*')
      .eq('id', project_id)
      .single();

    if (projectError || !project) {
      return res.status(404).json({ error: 'Project not found' });
    }

    // Get total confirmed funding
    const { data: funding, error: fundingError } = await supabase
      .from('project_investor_funding')
      .select('jumlah_investasi')
      .eq('project_id', project_id)
      .eq('status_transfer', 'CONFIRMED');

    if (fundingError) {
      return res.status(400).json({ error: fundingError.message });
    }

    const totalFunded = funding?.reduce((sum, f) => sum + f.jumlah_investasi, 0) || 0;
    const fundingPercentage = project.target_funding > 0 ? (totalFunded / project.target_funding * 100) : 0;

    // Check if funding target is reached (100% or more)
    if (totalFunded >= project.target_funding) {
      // Update project status to FUNDED
      const { error: updateError } = await supabase
        .from('project_barang')
        .update({ 
          status: 'FUNDED',
          total_funded: totalFunded,
          funding_completed_at: new Date().toISOString()
        })
        .eq('id', project_id);

      if (updateError) {
        return res.status(400).json({ error: updateError.message });
      }

      // Create cicilan record
      const cicilanData = {
        id_member: project.id_member,
        project_id: project.id,
        nama_barang: project.nama_barang,
        harga_barang: project.harga_barang,
        total_harga_barang: project.harga_jual || project.harga_barang,
        uang_muka: project.uang_muka,
        biaya_cicilan: project.cicilan_per_bulan,
        waktu_cicilan: project.durasi_cicilan,
        tanggal_pengajuan: new Date().toISOString().split('T')[0],
        tanggal_cicilan_ke_1: new Date().toISOString().split('T')[0],
        jatuh_tempo_hari: project.tanggal_jatuhtempo || 10,
        pembayaran_diterima: project.uang_muka, // Uang muka sudah terbayar
        sisa_cicilan: project.durasi_cicilan,
        sisa_biaya_cicilan: (project.harga_jual || project.harga_barang) - project.uang_muka,
        keterangan_jatuh_tempo: 'Cicilan aktif, menunggu pembayaran',
        status: 'ACTIVE',
        created_at: new Date().toISOString()
      };

      const { data: cicilan, error: cicilanError } = await supabase
        .from('cicilan')
        .insert(cicilanData)
        .select()
        .single();

      if (cicilanError) {
        console.error('Error creating cicilan:', cicilanError);
        return res.status(400).json({ error: cicilanError.message });
      }

      res.json({
        status: 'success',
        message: 'Project funding completed and cicilan activated',
        data: {
          project_id: project.id,
          cicilan_id: cicilan.id,
          total_funded: totalFunded,
          funding_percentage: Math.round(fundingPercentage),
          cicilan_status: 'ACTIVE'
        }
      });

    } else {
      res.json({
        status: 'pending',
        message: 'Project funding not yet complete',
        data: {
          project_id: project.id,
          total_funded: totalFunded,
          target_funding: project.target_funding,
          funding_percentage: Math.round(fundingPercentage),
          remaining_needed: project.target_funding - totalFunded
        }
      });
    }

  } catch (error) {
    console.error('Error checking funding:', error);
    res.status(500).json({ error: error.message });
  }
});

// GET pengajuan by nasabah ID
router.get('/nasabah/:nasabah_id', async (req, res) => {
  try {
    const { nasabah_id } = req.params;

    // Get projects created by this nasabah
    const { data: projects, error } = await supabase
      .from('project_barang')
      .select(`
        *,
        funding:project_investor_funding(
          id,
          jumlah_investasi,
          status_transfer,
          tanggal_investasi,
          investor:investor_id(nama_investor)
        ),
        cicilan:cicilan!cicilan_project_id_fkey(
          id,
          pembayaran_diterima,
          sisa_cicilan,
          tanggal_bayar
        )
      `)
      .eq('id_member', nasabah_id)
      .not('uang_muka', 'is', null) // Filter hanya pengajuan cicilan
      .order('created_at', { ascending: false });

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    // Calculate funding status for each project
    const projectsWithStatus = projects.map(project => {
      const confirmedFunding = project.funding?.filter(f => f.status_transfer === 'CONFIRMED') || [];
      const totalFunded = confirmedFunding.reduce((sum, f) => sum + f.jumlah_investasi, 0);
      const fundingPercentage = project.target_funding > 0 ? (totalFunded / project.target_funding * 100) : 0;

      return {
        ...project,
        total_funded: totalFunded,
        funding_percentage: Math.round(fundingPercentage),
        confirmed_funding_count: confirmedFunding.length,
        has_active_cicilan: project.cicilan && project.cicilan.length > 0
      };
    });

    res.json({
      status: 'success',
      data: projectsWithStatus
    });

  } catch (error) {
    console.error('Error fetching pengajuan:', error);
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;