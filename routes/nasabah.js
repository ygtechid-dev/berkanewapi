const express = require('express');
const router = express.Router();
const supabase = require('../config/supabase');

const multer = require('multer');
const path = require('path');
const fs = require('fs');


// GET all nasabah

// Configure multer for file uploads
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    const uploadDir = 'uploads/nasabah/';
    
    // Create directory if it doesn't exist
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }
    
    cb(null, uploadDir);
  },
  filename: function (req, file, cb) {
    // Generate unique filename
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    const ext = path.extname(file.originalname);
    cb(null, file.fieldname + '-' + uniqueSuffix + ext);
  }
});

// File filter for images only
const fileFilter = (req, file, cb) => {
  if (file.mimetype.startsWith('image/')) {
    cb(null, true);
  } else {
    cb(new Error('Only image files are allowed!'), false);
  }
};

const upload = multer({ 
  storage: storage,
  fileFilter: fileFilter,
  limits: {
    fileSize: 5 * 1024 * 1024 // 5MB limit
  }
});

// Handle multiple file uploads
const uploadFields = upload.fields([
  { name: 'foto_ktp', maxCount: 1 },
  { name: 'foto_selfie', maxCount: 1 },
  { name: 'kartu_pegawai', maxCount: 1 }
]);

router.post('/', uploadFields, async (req, res) => {
  console.log('Request body:', req.body);
  console.log('Uploaded files:', req.files);
  
  try {
    // Extract form data
    const formData = { ...req.body };
    
    // Handle boolean fields (convert string to boolean)
    if (formData.domisili_sesuai_ktp !== undefined) {
      formData.domisili_sesuai_ktp = formData.domisili_sesuai_ktp === 'true';
    }
    
    if (formData.memiliki_cicilan_lain !== undefined) {
      formData.memiliki_cicilan_lain = formData.memiliki_cicilan_lain === 'true';
    }
    
    if (formData.verifikasi !== undefined) {
      formData.verifikasi = formData.verifikasi === 'true';
    }
    
    // Handle numeric fields
    const numericFields = ['penghasilan_per_bulan', 'cicilan_per_bulan', 'sisa_cicilan_bulan', 'lama_bekerja_tahun'];
    numericFields.forEach(field => {
      if (formData[field] && formData[field] !== '') {
        formData[field] = parseInt(formData[field]);
      }
    });
    
    // Handle file uploads - store file paths or URLs
    if (req.files) {
      if (req.files.foto_ktp && req.files.foto_ktp[0]) {
        // If you're serving static files, create URL path
        formData.foto_ktp = `/uploads/nasabah/${req.files.foto_ktp[0].filename}`;
        // Or store full server URL
        // formData.foto_ktp = `${req.protocol}://${req.get('host')}/uploads/nasabah/${req.files.foto_ktp[0].filename}`;
      }
      
      if (req.files.foto_selfie && req.files.foto_selfie[0]) {
        formData.foto_selfie = `/uploads/nasabah/${req.files.foto_selfie[0].filename}`;
      }
      
      if (req.files.kartu_pegawai && req.files.kartu_pegawai[0]) {
        formData.kartu_pegawai = `/uploads/nasabah/${req.files.kartu_pegawai[0].filename}`;
      }
    }
    
    // Remove fields that shouldn't be in database (if any)
    delete formData.password; // Handle password separately if needed
    delete formData.role; // Handle role separately if needed
    delete formData.nomor_login; // Handle login separately if needed
    
    console.log('Processed form data:', formData);
    
    // Insert into Supabase
    const { data, error } = await supabase
      .from('nasabah')
      .insert(formData)
      .select()
      .single();

    if (error) {
      console.error('Supabase error:', error);
      
      // Clean up uploaded files if database insert fails
      if (req.files) {
        Object.values(req.files).flat().forEach(file => {
          if (fs.existsSync(file.path)) {
            fs.unlinkSync(file.path);
          }
        });
      }
      
      return res.status(400).json({ error: error.message });
    }

    // If you need to handle user creation separately
   

    res.status(201).json({ 
      data,
      message: 'Nasabah berhasil didaftarkan'
    });
    
  } catch (error) {
    console.error('Server error:', error);
    
    // Clean up uploaded files if there's an error
    if (req.files) {
      Object.values(req.files).flat().forEach(file => {
        if (fs.existsSync(file.path)) {
          fs.unlinkSync(file.path);
        }
      });
    }
    
    res.status(500).json({ error: error.message });
  }
});

// Optional: Add endpoint to serve uploaded files
router.get('/uploads/:filename', (req, res) => {
  const filename = req.params.filename;
  const filepath = path.join(__dirname, '../uploads/nasabah/', filename);
  
  if (fs.existsSync(filepath)) {
    res.sendFile(filepath);
  } else {
    res.status(404).json({ error: 'File not found' });
  }
});

router.get('/', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('nasabah')
      .select('*')

   

    res.json({ data });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});


// GET nasabah by ID
router.get('/:id', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('nasabah')
      .select('*')
      .eq('id', req.params.id)
      .single();

    if (error) {
      return res.status(404).json({ error: 'Nasabah not found' });
    }

    res.json({ data });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET cicilan by nasabah ID
router.get('/:id/cicilan', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('cicilan')
      .select(`
        *,
        project_barang:project_id (kode_project, nama_barang)
      `)
      .eq('nasabah_id', req.params.id)
      .order('created_at', { ascending: false });

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    res.json({ data });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST create nasabah
router.post('/', async (req, res) => {

  console.log('reqbodnas', req.body);
  
  try {
    const { data, error } = await supabase
      .from('nasabah')
      .insert(req.body)
      .select()
      .single();

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    res.status(201).json({ data });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// PUT update nasabah
router.put('/:id', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('nasabah')
      .update(req.body)
      .eq('id', req.params.id)
      .select()
      .single();

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    res.json({ data });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});


// Tambahkan endpoint ini ke router nasabah yang sudah ada

// GET installment dashboard by nasabah ID
router.get('/:id/installment-dashboard', async (req, res) => {
  try {
    const nasabahId = req.params.id;

    // Debug: Log input parameter
    console.log('=== DEBUG INSTALLMENT DASHBOARD ===');
    console.log('Input nasabahId:', nasabahId);
    console.log('Type of nasabahId:', typeof nasabahId);

    // Get all cicilan for this nasabah
    const { data: cicilanList, error: cicilanError } = await supabase
      .from('cicilan')
      .select(`
        *,
        project_barang:project_id (kode_project, nama_barang, harga_barang)
      `)
      .eq('id_member', nasabahId)
      .order('created_at', { ascending: false });

    if (cicilanError) {
      console.error('Cicilan query error:', cicilanError);
      return res.status(400).json({ error: cicilanError.message });
    }

    // Debug: Log raw query result
    console.log('Raw cicilanList count:', cicilanList?.length || 0);
    console.log('Raw cicilanList data:', JSON.stringify(cicilanList, null, 2));

    // Debug: Check id_member values in result
    if (cicilanList && cicilanList.length > 0) {
      console.log('=== ID_MEMBER VALUES IN RESULT ===');
      cicilanList.forEach((cicilan, index) => {
        console.log(`Cicilan ${index}:`);
        console.log(`  - id_member: "${cicilan.id_member}" (type: ${typeof cicilan.id_member})`);
        console.log(`  - nama_barang: "${cicilan.nama_barang}"`);
        console.log(`  - Match with input: ${cicilan.id_member === nasabahId}`);
        console.log(`  - Strict comparison: ${cicilan.id_member === nasabahId}`);
        console.log(`  - Loose comparison: ${cicilan.id_member == nasabahId}`);
      });
    }

    // Debug: Try different query approaches
    console.log('=== TESTING DIFFERENT QUERY APPROACHES ===');
    
    // Test 1: Query with string comparison
    const { data: test1, error: error1 } = await supabase
      .from('cicilan')
      .select('id, id_member, nama_barang')
      .eq('id_member', nasabahId.toString());
    
    console.log('Test 1 - String comparison result count:', test1?.length || 0);
    
    // Test 2: Query with LIKE
    const { data: test2, error: error2 } = await supabase
      .from('cicilan')
      .select('id, id_member, nama_barang')
      .like('id_member', `%${nasabahId}%`);
    
    console.log('Test 2 - LIKE comparison result count:', test2?.length || 0);
    
    // Test 3: Get all cicilan and filter manually
    const { data: allCicilan, error: error3 } = await supabase
      .from('cicilan')
      .select('id, id_member, nama_barang')
      .limit(5);
    
    console.log('Test 3 - All cicilan sample:');
    allCicilan?.forEach((c, i) => {
      console.log(`  ${i}: id_member="${c.id_member}", nama="${c.nama_barang}"`);
    });

    // Filter manually to see what works
    const manualFiltered = cicilanList?.filter(c => {
      return c.id_member === nasabahId || 
             c.id_member === nasabahId.toString() ||
             c.id_member?.toString() === nasabahId.toString();
    });

    console.log('Manual filter result count:', manualFiltered?.length || 0);
    console.log('Manual filtered data:', manualFiltered);

    // Calculate financial summary using filtered data
    const filteredCicilanList = manualFiltered || [];
    
    let totalRemaining = 0;
    let totalPaid = 0;
    let totalAmount = 0;
    let nextPayment = null;
    let nearestDueDate = null;

    for (const cicilan of filteredCicilanList) {
      // Calculate totals
      totalAmount += cicilan.total_harga_barang || cicilan.total_harga || 0;
      totalPaid += cicilan.pembayaran_diterima || cicilan.jumlah_terbayar || 0;
      totalRemaining += (cicilan.total_harga_barang || cicilan.total_harga || 0) - (cicilan.pembayaran_diterima || cicilan.jumlah_terbayar || 0);

      // Find next payment (earliest due date that's not fully paid)
      const remaining = (cicilan.total_harga_barang || cicilan.total_harga || 0) - (cicilan.pembayaran_diterima || cicilan.jumlah_terbayar || 0);
      if (remaining > 0) {
        // Use jatuh_tempo_selanjutnya if available
        let nextPaymentDate;
        if (cicilan.jatuh_tempo_selanjutnya) {
          nextPaymentDate = new Date(cicilan.jatuh_tempo_selanjutnya);
        } else if (cicilan.tanggal_cicilan_ke_1) {
          nextPaymentDate = new Date(cicilan.tanggal_cicilan_ke_1);
        } else {
          // Fallback calculation
          const startDate = new Date(cicilan.tanggal_pengajuan || cicilan.created_at);
          startDate.setMonth(startDate.getMonth() + 1);
          nextPaymentDate = startDate;
        }
        
        const currentDate = new Date();
        if (nextPaymentDate >= currentDate.setHours(0, 0, 0, 0)) {
          if (!nearestDueDate || nextPaymentDate < nearestDueDate) {
            nearestDueDate = nextPaymentDate;
            nextPayment = {
              project_id: cicilan.project_id,
              project_name: cicilan.project_barang?.nama_barang || cicilan.nama_barang || 'Unknown',
              project_code: cicilan.project_barang?.kode_project || 'Unknown',
              amount: cicilan.biaya_cicilan || cicilan.jumlah_cicilan || 0,
              due_date: nextPaymentDate.toISOString().split('T')[0],
              cicilan_id: cicilan.id
            };
          }
        }
      }
    }

    // Get recent payment history (adjust field names based on actual structure)
    console.log('=== FETCHING PAYMENT HISTORY ===');
    const { data: recentPayments, error: paymentsError } = await supabase
      .from('pembayaran_cicilan')
      .select('*')
      .eq('id_member', nasabahId)
      .order('tanggal_bayar', { ascending: false })
      .limit(5);

    if (paymentsError) {
      console.error('Error fetching recent payments:', paymentsError);
    } else {
      console.log('Recent payments count:', recentPayments?.length || 0);
    }

    // Prepare response
    const dashboardData = {
      financial_summary: {
        total_amount: totalAmount,
        total_paid: totalPaid,
        total_remaining: totalRemaining,
        completion_percentage: totalAmount > 0 ? Math.round((totalPaid / totalAmount) * 100) : 0
      },
      next_payment: nextPayment,
      active_installments: filteredCicilanList.filter(c => 
        (c.total_harga_barang || c.total_harga || 0) - (c.pembayaran_diterima || c.jumlah_terbayar || 0) > 0
      ).length,
      completed_installments: filteredCicilanList.filter(c => 
        (c.total_harga_barang || c.total_harga || 0) - (c.pembayaran_diterima || c.jumlah_terbayar || 0) <= 0
      ).length,
      recent_payments: recentPayments || []
    };

    console.log('=== FINAL DASHBOARD DATA ===');
    console.log('Dashboard summary:', {
      total_amount: dashboardData.financial_summary.total_amount,
      total_paid: dashboardData.financial_summary.total_paid,
      total_remaining: dashboardData.financial_summary.total_remaining,
      active_installments: dashboardData.active_installments,
      has_next_payment: !!dashboardData.next_payment
    });

    res.json({
      status: 'success',
      data: dashboardData
    });

  } catch (error) {
    console.error('Error fetching installment dashboard:', error);
    res.status(500).json({ error: error.message });
  }
});

// GET detailed cicilan with payment history
router.get('/:id/cicilan/:cicilanId/detail', async (req, res) => {
  try {
    const { id: nasabahId, cicilanId } = req.params;

    // Get cicilan detail
    const { data: cicilan, error: cicilanError } = await supabase
      .from('cicilan')
      .select(`
        *,
        project_barang:project_id (*)
      `)
      .eq('id', cicilanId)
      .eq('nasabah_id', nasabahId)
      .single();

    if (cicilanError || !cicilan) {
      return res.status(404).json({ error: 'Cicilan not found' });
    }

    // Get payment history for this cicilan
    const { data: payments, error: paymentsError } = await supabase
      .from('pembayaran_cicilan')
      .select('*')
      .eq('cicilan_id', cicilanId)
      .order('tanggal_bayar', { ascending: false });

    if (paymentsError) {
      return res.status(400).json({ error: paymentsError.message });
    }

    // Calculate payment schedule
    const startDate = new Date(cicilan.tanggal_cicilan);
    const monthlyPayment = cicilan.jumlah_cicilan || 0;
    const totalPayments = Math.ceil((cicilan.total_harga || 0) / monthlyPayment);
    
    const paymentSchedule = [];
    for (let i = 0; i < totalPayments; i++) {
      const dueDate = new Date(startDate);
      dueDate.setMonth(startDate.getMonth() + i);
      
      const payment = payments.find(p => {
        const paymentDate = new Date(p.tanggal_bayar);
        return paymentDate.getMonth() === dueDate.getMonth() && 
               paymentDate.getFullYear() === dueDate.getFullYear();
      });
      
      paymentSchedule.push({
        installment_number: i + 1,
        due_date: dueDate.toISOString().split('T')[0],
        amount: monthlyPayment,
        status: payment ? 'PAID' : 'PENDING',
        paid_date: payment ? payment.tanggal_bayar : null,
        paid_amount: payment ? payment.jumlah_bayar : null
      });
    }

    res.json({
      status: 'success',
      data: {
        cicilan,
        payment_history: payments,
        payment_schedule: paymentSchedule,
        summary: {
          total_amount: cicilan.total_harga || 0,
          paid_amount: cicilan.jumlah_terbayar || 0,
          remaining_amount: (cicilan.total_harga || 0) - (cicilan.jumlah_terbayar || 0),
          total_installments: totalPayments,
          paid_installments: payments.length,
          remaining_installments: totalPayments - payments.length
        }
      }
    });

  } catch (error) {
    console.error('Error fetching cicilan detail:', error);
    res.status(500).json({ error: error.message });
  }
});


module.exports = router;
