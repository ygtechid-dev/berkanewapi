// =============================================
// routes/project.js - Enhanced with Balance Integration
// =============================================
const express = require('express');
const router = express.Router();
const supabase = require('../config/supabase');

// Helper function to ensure balance exists
const ensureBalance = async (userId, userType) => {
  const { data: existingBalance, error: fetchError } = await supabase
    .from('balance')
    .select('*')
    .eq('user_id', userId)
    .eq('user_type', userType)
    .single();

  if (existingBalance) {
    return { data: existingBalance, error: null };
  }

  const { data: newBalance, error: createError } = await supabase
    .from('balance')
    .insert({
      user_id: userId,
      user_type: userType,
      current_balance: 0,
      available_balance: 0,
      held_balance: 0,
      total_topup: 0,
      total_withdraw: 0
    })
    .select()
    .single();

  return { data: newBalance, error: createError };
};

// Add balance history record
const addBalanceHistory = async (balanceId, transactionType, amount, balanceBefore, balanceAfter, description, referenceId = null, referenceType = null, metadata = null) => {
  const { data, error } = await supabase
    .from('balance_history')
    .insert({
      balance_id: balanceId,
      transaction_type: transactionType,
      amount: amount,
      balance_before: balanceBefore,
      balance_after: balanceAfter,
      description: description,
      reference_id: referenceId,
      reference_type: referenceType,
      metadata: metadata
    });

  return { data, error };
};

// GET all projects with enhanced filtering
router.get('/', async (req, res) => {
  try {
    const { 
      page = 1, 
      limit = 10, 
      kategori = '', 
      status = '', 
      search = '',
      min_investment = '',
      max_investment = '',
      sort_by = 'created_at',
      sort_order = 'desc'
    } = req.query;
    
    const offset = (page - 1) * limit;

    let query = supabase
      .from('project_barang')
      .select('*', { count: 'exact' });

    // Filters
    if (kategori) {
      query = query.eq('kategori', kategori);
    }

    if (status) {
      query = query.eq('status', status);
    }

    if (search) {
      query = query.or(`nama_barang.ilike.%${search}%,kode_project.ilike.%${search}%,deskripsi.ilike.%${search}%`);
    }

    if (min_investment) {
      query = query.gte('minimum_investasi', parseFloat(min_investment));
    }

    if (max_investment) {
      query = query.lte('minimum_investasi', parseFloat(max_investment));
    }

    // Sorting
    const ascending = sort_order.toLowerCase() === 'asc';
    query = query.order(sort_by, { ascending });

    // Pagination
    query = query.range(offset, offset + limit - 1);

    const { data, error, count } = await query;

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    // Calculate funding status for each project
    const projectsWithFunding = await Promise.all(
      data.map(async (project) => {
        const { data: funding } = await supabase
          .from('project_investor_funding')
          .select('jumlah_investasi')
          .eq('project_id', project.id)
          .eq('status_transfer', 'CONFIRMED');

        const totalFunded = funding?.reduce((sum, f) => sum + f.jumlah_investasi, 0) || 0;
        const fundingPercentage = project.target_funding > 0 ? (totalFunded / project.target_funding * 100) : 0;

        return {
          ...project,
          total_funded: totalFunded,
          funding_percentage: Math.round(fundingPercentage * 100) / 100,
          remaining_funding: Math.max(0, project.target_funding - totalFunded),
          is_fully_funded: totalFunded >= project.target_funding
        };
      })
    );

    res.json({
      status: 'success',
      data: projectsWithFunding,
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

// GET project by ID dengan funding details
router.get('/:id', async (req, res) => {
  try {
    const { data: project, error } = await supabase
      .from('project_barang')
      .select('*')
      .eq('id', req.params.id)
      .single();

    if (error) {
      return res.status(404).json({ error: 'Project not found' });
    }

    // Get funding details dengan investor info
    const { data: funding } = await supabase
      .from('project_investor_funding')
      .select(`
        *,
        investor:investor_id (
          id_investor,
          nama_investor,
          user_investor:user_investor_id (
            nama_lengkap,
            nomor_hp
          )
        )
      `)
      .eq('project_id', req.params.id)
      .order('created_at', { ascending: false });

    // Calculate funding status
    const totalFunded = funding?.reduce((sum, f) => sum + f.jumlah_investasi, 0) || 0;
    const fundingPercentage = project.target_funding > 0 ? (totalFunded / project.target_funding * 100) : 0;

    // Get nasabah info if exists
    let nasabahInfo = null;
    if (project.nasabah_id) {
      const { data: nasabah } = await supabase
        .from('nasabah')
        .select('id, nama_lengkap, nomor_wa')
        .eq('id', project.nasabah_id)
        .single();
      
      nasabahInfo = nasabah;
    }

    res.json({ 
      status: 'success',
      data: {
        ...project,
        total_funded: totalFunded,
        funding_percentage: Math.round(fundingPercentage * 100) / 100,
        remaining_funding: Math.max(0, project.target_funding - totalFunded),
        is_fully_funded: totalFunded >= project.target_funding,
        funding_details: funding || [],
        investor_count: funding?.length || 0,
        nasabah_info: nasabahInfo
      }
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET projects available for funding
router.get('/status/funding-available', async (req, res) => {
  try {
    const { limit = 10 } = req.query;

    const { data, error } = await supabase
      .from('project_barang')
      .select('*')
      .in('status', ['OPEN_FUNDING', 'DRAFT'])
      .order('created_at', { ascending: false })
      .limit(parseInt(limit));

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    // Add funding information
    const projectsWithFunding = await Promise.all(
      data.map(async (project) => {
        const { data: funding } = await supabase
          .from('project_investor_funding')
          .select('jumlah_investasi')
          .eq('project_id', project.id)
          .eq('status_transfer', 'CONFIRMED');

        const totalFunded = funding?.reduce((sum, f) => sum + f.jumlah_investasi, 0) || 0;
        const fundingPercentage = project.target_funding > 0 ? (totalFunded / project.target_funding * 100) : 0;

        return {
          ...project,
          total_funded: totalFunded,
          funding_percentage: Math.round(fundingPercentage * 100) / 100,
          remaining_funding: Math.max(0, project.target_funding - totalFunded)
        };
      })
    );

    res.json({ 
      status: 'success',
      data: projectsWithFunding 
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET projects available for cicilan
router.get('/status/cicilan-available', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('project_barang')
      .select('*')
      .in('status', ['FUNDED', 'AVAILABLE'])
      .gt('stok_tersedia', 0)
      .order('created_at', { ascending: false });

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    res.json({ 
      status: 'success',
      data 
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST invest in project
router.post('/:id/invest', async (req, res) => {
  try {
    const { id: project_id } = req.params;
    const { 
      investor_id, 
      user_investor_id,
      jumlah_investasi, 
      metode_transfer,
      notes 
    } = req.body;

    // Validation
    if (!investor_id || !user_investor_id || !jumlah_investasi) {
      return res.status(400).json({ 
        error: 'Required fields: investor_id, user_investor_id, jumlah_investasi' 
      });
    }

    if (jumlah_investasi <= 0) {
      return res.status(400).json({ error: 'Investment amount must be greater than 0' });
    }

    // Get project details
    const { data: project, error: projectError } = await supabase
      .from('project_barang')
      .select('*')
      .eq('id', project_id)
      .single();

    if (projectError || !project) {
      return res.status(404).json({ error: 'Project not found' });
    }

    if (project.status !== 'OPEN_FUNDING') {
      return res.status(400).json({ error: 'Project is not open for funding' });
    }

    // Check minimum investment
    if (project.minimum_investasi && jumlah_investasi < project.minimum_investasi) {
      return res.status(400).json({ 
        error: `Minimum investment is ${project.minimum_investasi}` 
      });
    }

    // Get current funding
    const { data: currentFunding } = await supabase
      .from('project_investor_funding')
      .select('jumlah_investasi')
      .eq('project_id', project_id)
      .eq('status_transfer', 'CONFIRMED');

    const totalCurrentFunding = currentFunding?.reduce((sum, f) => sum + f.jumlah_investasi, 0) || 0;
    const remainingFunding = project.target_funding - totalCurrentFunding;

    if (jumlah_investasi > remainingFunding) {
      return res.status(400).json({ 
        error: `Investment amount exceeds remaining funding needed. Remaining: ${remainingFunding}` 
      });
    }

    // Get investor balance
    const { data: balance, error: balanceError } = await ensureBalance(user_investor_id, 'investor');

    if (balanceError) {
      return res.status(400).json({ error: 'Failed to get investor balance' });
    }

    // Check if investor has sufficient balance
    if (parseFloat(balance.available_balance) < parseFloat(jumlah_investasi)) {
      return res.status(400).json({ 
        error: 'Insufficient balance',
        available_balance: balance.available_balance,
        required: jumlah_investasi
      });
    }

    // Generate investment code
    const generateInvestmentCode = () => {
      const timestamp = Date.now().toString();
      const random = Math.floor(Math.random() * 1000).toString().padStart(3, '0');
      return `INV-${timestamp.slice(-6)}${random}`;
    };

    const investmentCode = generateInvestmentCode();

    // Create investment record
    const { data: investment, error: investmentError } = await supabase
      .from('project_investor_funding')
      .insert({
        project_id,
        investor_id,
        jumlah_investasi: parseFloat(jumlah_investasi),
        metode_transfer: metode_transfer || 'BALANCE',
        status_transfer: 'CONFIRMED', // Since using balance, auto-confirm
        tanggal_transfer: new Date().toISOString(),
       
      })
      .select()
      .single();

    if (investmentError) {
      return res.status(400).json({ error: investmentError.message });
    }

    // Update investor balance - hold the investment amount
    const newAvailableBalance = parseFloat(balance.available_balance) - parseFloat(jumlah_investasi);
    const newHeldBalance = parseFloat(balance.held_balance) + parseFloat(jumlah_investasi);

    const { error: updateBalanceError } = await supabase
      .from('balance')
      .update({
        available_balance: newAvailableBalance,
        held_balance: newHeldBalance,
        last_transaction_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      })
      .eq('id', balance.id);

    if (updateBalanceError) {
      return res.status(400).json({ error: 'Failed to update balance' });
    }

    // Add balance history
    await addBalanceHistory(
      balance.id,
      'hold',
      parseFloat(jumlah_investasi),
      parseFloat(balance.available_balance),
      newAvailableBalance,
      `Investment in project: ${project.nama_barang} - ${investmentCode}`,
      investment.id,
      'project_investment',
      {
        project_id: project_id,
        project_name: project.nama_barang,
        investment_code: investmentCode
      }
    );

    // Update investor total investment
    const { error: updateInvestorError } = await supabase
      .from('investor')
      .update({
        total_investment: jumlah_investasi,
        total_pembiayaan:  jumlah_investasi,
        updated_at: new Date().toISOString()
      })
      .eq('user_investor_id', user_investor_id);

    if (updateInvestorError) {
      console.error('Error updating investor totals:', updateInvestorError);
    }

    // Check if project is now fully funded
    const newTotalFunding = totalCurrentFunding + parseFloat(jumlah_investasi);
    if (newTotalFunding >= project.target_funding) {
      // Auto-update project status to FUNDED
      await supabase
        .from('project_barang')
        .update({ 
          status: 'FUNDED',
          total_funded: newTotalFunding,
          funding_completed_at: new Date().toISOString()
        })
        .eq('id', project_id);

      // Create cicilan if nasabah_id exists
      if (project.nasabah_id) {
        const cicilanData = {
          id_member: project.nasabah_id,
          project_id: project.id,
          total_harga: project.harga_jual || project.harga_barang,
          uang_muka: project.uang_muka || 0,
          jumlah_cicilan: project.cicilan_per_bulan || 0,
          periode_cicilan: project.durasi_cicilan || 12,
          tanggal_cicilan: new Date().toISOString().split('T')[0],
          tanggal_jatuhtempo: project.tanggal_jatuhtempo || 1,
          status: 'ACTIVE',
          jumlah_terbayar: project.uang_muka || 0,
          sisa_cicilan: project.durasi_cicilan || 12,
          created_at: new Date().toISOString()
        };

        await supabase
          .from('cicilan')
          .insert(cicilanData);
      }
    }

    res.status(201).json({
      status: 'success',
      message: 'Investment successful',
      data: {
        investment,
        project_fully_funded: newTotalFunding >= project.target_funding,
        new_total_funding: newTotalFunding,
        remaining_balance: newAvailableBalance
      }
    });

  } catch (error) {
    console.error('Error processing investment:', error);
    res.status(500).json({ error: error.message });
  }
});

// GET investor's investments
router.get('/investor/:investor_id/investments', async (req, res) => {
  try {
    const { investor_id } = req.params;
    const { page = 1, limit = 20, status } = req.query;

    let query = supabase
      .from('project_investor_funding')
      .select(`
        *,
        project_barang:project_id (
          nama_barang,
          kode_project,
          harga_barang,
          target_funding,
          status,
          url_foto_project
        )
      `)
      .eq('investor_id', investor_id)
      .order('created_at', { ascending: false });

    if (status) {
      query = query.eq('status_transfer', status);
    }

    // Pagination
    const from = (page - 1) * limit;
    const to = from + limit - 1;
    query = query.range(from, to);

    const { data, error, count } = await query;

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    res.json({
      status: 'success',
      data,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total: count
      }
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST create project
router.post('/', async (req, res) => {
  try {
    const projectData = { ...req.body };
    
    // Generate project code if not provided
    if (!projectData.kode_project) {
      const timestamp = Date.now().toString();
      const random = Math.floor(Math.random() * 1000).toString().padStart(3, '0');
      projectData.kode_project = `PRJ-${timestamp.slice(-6)}${random}`;
    }

    // Set default values
    projectData.status = projectData.status || 'DRAFT';
    projectData.total_funded = 0;

    const { data, error } = await supabase
      .from('project_barang')
      .insert(projectData)
      .select()
      .single();

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    res.status(201).json({ 
      status: 'success',
      message: 'Project created successfully',
      data 
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// PUT update project
router.put('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const updateData = { ...req.body };
    
    // Remove fields that shouldn't be updated
    delete updateData.id;
    delete updateData.created_at;
    
    // Add updated_at timestamp
    updateData.updated_at = new Date().toISOString();

    const { data, error } = await supabase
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
      message: 'Project updated successfully',
      data
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST auto-check funding status
router.post('/:id/auto-check-funding', async (req, res) => {
  try {
    const { id: project_id } = req.params;

    // Get project details
    const { data: project, error: projectError } = await supabase
      .from('project_barang')
      .select('*')
      .eq('id', project_id)
      .single();

    if (projectError || !project) {
      return res.status(404).json({ error: 'Project not found' });
    }

    if (project.status !== 'OPEN_FUNDING') {
      return res.json({
        status: 'info',
        message: 'Project is not in OPEN_FUNDING status',
        data: { project_status: project.status }
      });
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

    if (totalFunded >= project.target_funding) {
      await supabase
        .from('project_barang')
        .update({ 
          status: 'FUNDED',
          total_funded: totalFunded,
          funding_completed_at: new Date().toISOString()
        })
        .eq('id', project_id);

      return res.json({
        status: 'success',
        message: 'Project funding completed',
        data: {
          project_id: project.id,
          total_funded: totalFunded,
          target_funding: project.target_funding,
          funding_completed: true
        }
      });
    }

    res.json({
      status: 'pending',
      message: 'Project funding not yet complete',
      data: {
        project_id: project.id,
        total_funded: totalFunded,
        target_funding: project.target_funding,
        funding_percentage: Math.round((totalFunded / project.target_funding) * 100)
      }
    });

  } catch (error) {
    console.error('Error auto-checking funding:', error);
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;